// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * rateLimit.ts — two small in-memory limiters, and whose allowance a request spends.
 *
 * Neither is ever keyed on `req.ip`: `trustProxy` is off precisely because this container is
 * port-mapped directly, so an `X-Forwarded-For` a client set itself must never become a limiter
 * key — that would make both of these bypassable with a header. The key is the real TCP peer, or
 * `visitorAddress` where a tunnel full of visitors would otherwise share one allowance.
 */
import fs from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';

// ── Whose allowance ───────────────────────────────────────────────────────────
//
// The same rule and the same code as OpenMasjidDonations' rateLimit.ts, so the two apps cannot
// disagree about who a visitor is. Change both together.

/** One bucket per visitor: an IPv4 address, or an IPv6 /64 — one home line holds the whole /64, so
 *  counting single addresses would hand each visitor 2^64 fresh allowances. '' if not an address. */
function bucketOf(raw: string): string {
  const ip = raw.trim().replace(/^::ffff:(?=\d+\.)/i, '');
  const kind = isIP(ip);
  if (kind !== 6) return kind ? ip : '';
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array<string>(zeros).fill('0'), ...right];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/** The address of this container's own Docker gateway, which is what OpenMasjidOS connects from. A
 *  computer on the masjid's network keeps its own address, so it is not mistaken for this. ''
 *  outside a container. */
export function dockerGateway(routes?: string): string {
  try {
    if (routes === undefined && !fs.existsSync('/.dockerenv')) return '';
    const table = routes ?? fs.readFileSync('/proc/net/route', 'utf8');
    const hex = table.split('\n').map((l) => l.trim().split(/\s+/)).find((c) => c[1] === '00000000')?.[2] ?? '';
    // Little-endian hex: 010012AC is 172.18.0.1.
    return /^[0-9A-F]{8}$/i.test(hex) ? (hex.match(/../g) ?? []).reverse().map((b) => parseInt(b, 16)).join('.') : '';
  } catch {
    return '';
  }
}

/**
 * Who is asking, and whether a proxy of ours told us.
 *
 * Normally the machine that connected. Only when that machine is loopback or OpenMasjidOS
 * (`gateway`) is the visitor's address read from the headers the proxy sets; anyone else typing
 * those headers is ignored. Cloudflare APPENDS to X-Forwarded-For, so only its last entry was not
 * typed by the visitor.
 *
 * `proxied` callers still need a shared ceiling on top: somebody who can reach the platform's own
 * port on the LAN can type a different `cf-connecting-ip` every time and be believed by it.
 */
export function visitorAddress(peer: string, headers: IncomingHttpHeaders, gateway: string): { who: string; proxied: boolean } {
  const from = bucketOf(peer) || peer;
  const proxied = from.startsWith('127.') || peer === '::1' || (gateway !== '' && from === gateway);
  if (!proxied) return { who: from, proxied };
  const cf = headers['cf-connecting-ip'];
  const xff = headers['x-forwarded-for'];
  const said = (typeof cf === 'string' && cf) || String(xff ?? '').split(',').pop() || '';
  return { who: bucketOf(said) || from, proxied };
}

// ── Failed-login backoff ──────────────────────────────────────────────────────

interface Entry {
  fails: number;
  lockedUntil: number;
  /** When we last saw a failure from this peer — what the sweep ages entries out on. */
  seen: number;
}

const MAX_FREE = 5; // attempts before backoff starts
const BASE_MS = 2000; // first lockout step
const MAX_MS = 5 * 60 * 1000; // cap one lockout at 5 minutes
/** Forget a peer that has not failed for this long. Far longer than the longest single
 *  lockout, so ageing an entry out can never shorten a live one. */
const IDLE_MS = 60 * 60 * 1000;

/**
 * Exponential backoff on failed admin logins. This is the real defence behind a password a
 * volunteer chose — without it, a short password is trivially brute-forced over the LAN, and
 * this app is also published on a public hostname through the tunnel.
 */
export class LoginLimiter {
  private readonly map = new Map<string, Entry>();

  constructor() {
    const sweep = setInterval(() => this.sweep(), 10 * 60 * 1000);
    // unref so an idle timer never holds the process open on shutdown.
    sweep.unref?.();
  }

  /**
   * Drop peers that are not currently locked out and have not failed for an hour.
   *
   * BOTH conditions matter. `lockedUntil <= now` means an entry is never evicted mid-lockout —
   * evicting one would hand an attacker a fresh allowance on every sweep, which is a
   * rate-limit bypass hiding inside a memory fix. The `seen` ageing means an admin who
   * mistyped twice last month is not remembered for ever.
   */
  private sweep(now = Date.now()): void {
    for (const [k, e] of this.map) {
      if (e.lockedUntil <= now && now - e.seen > IDLE_MS) this.map.delete(k);
    }
  }

  /** Entries currently held. Exposed for the regression test that pins the sweep. */
  size(): number {
    return this.map.size;
  }

  /** Run the sweep now, with an injectable clock (tests; the interval uses the real one). */
  sweepNow(now = Date.now()): void {
    this.sweep(now);
  }

  /** ms the caller must wait before another attempt (0 = allowed now). */
  retryAfterMs(peer: string, now = Date.now()): number {
    const e = this.map.get(peer);
    if (!e) return 0;
    const left = e.lockedUntil - now;
    return left > 0 ? left : 0;
  }

  fail(peer: string, now = Date.now()): void {
    const e = this.map.get(peer) ?? { fails: 0, lockedUntil: 0, seen: 0 };
    e.seen = now;
    e.fails += 1;
    if (e.fails > MAX_FREE) {
      e.lockedUntil = now + Math.min(MAX_MS, BASE_MS * 2 ** (e.fails - MAX_FREE - 1));
    }
    this.map.set(peer, e);
  }

  succeed(peer: string): void {
    this.map.delete(peer);
  }
}

// ── Per-minute request cap ────────────────────────────────────────────────────

/**
 * A fixed-window per-minute cap, for unauthenticated routes that cost something REAL —
 * specifically the ones that make an outbound call to the OpenMasjidOS core on every request.
 *
 * Without a cap those routes turn this container into an unmetered amplifier against the
 * platform, and each call also occupies one of a Pi's sockets for several seconds. The cap is
 * set far above any real page load, so it can never get in the way of the thing it protects.
 */
export function makeRateLimiter(perMinute: number, windowMs = 60_000) {
  const hits = new Map<string, { c: number; reset: number }>();
  return (peer: string, now = Date.now()): boolean => {
    // Bounded: an attacker cycling source addresses must not grow this without limit.
    if (hits.size > 5000) for (const [k, w] of hits) if (w.reset <= now) hits.delete(k);
    const w = hits.get(peer);
    if (!w || w.reset <= now) {
      hits.set(peer, { c: 1, reset: now + windowMs });
      return true;
    }
    if (w.c >= perMinute) return false;
    w.c += 1;
    return true;
  };
}
