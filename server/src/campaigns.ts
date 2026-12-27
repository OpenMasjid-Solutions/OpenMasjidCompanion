// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * campaigns.ts — the masjid's appeals, read from OpenMasjidDonations.
 *
 * **This app never touches money** (CLAUDE.md §2). It reads what a donor page shows, renders a
 * tile, and links out. There is no Stripe SDK here, no card field, no intent, no receipt. Giving
 * happens on the Donations page.
 *
 * TWO SOURCES, one ordered list:
 *
 *  - **`donations/appeals` over the platform's app-to-app broker** — the Donations on this box.
 *    The admin turns appeals on by name and we keep only the appeal's `id`, so a renamed appeal,
 *    a changed address or a new domain is right again on the next poll.
 *  - **A pasted link**, for a Donations somewhere else (its own domain, another box), read from
 *    the same public JSON any browser loading that donor page reads.
 *
 * **Choosing is the feature.** A masjid running a private staff appeal alongside a public Ramadan
 * one does not want the first on a noticeboard, so nothing is shown until somebody turns it on.
 *
 * THE POSTURE, matching fabric.ts, because operationally this is another app's output:
 *
 *  - A timeout and a size cap on every call. It never throws.
 *  - Everything parsed with zod and re-emitted field by field. Nothing from either source reaches
 *    a musalli's screen without having been named here first — an image URL that is not http(s)
 *    is dropped, not rendered.
 *  - Serve-stale-on-error: a Donations restart must not empty the appeals section.
 */
import { z } from 'zod';
import { readBody } from './body';
import { Cached, KEEP, type Load, loaded } from './cache';
import { type BrokerFailure, brokerCall, isPrivateHost } from './fabric';
import { makeLog } from './logger';
import type { Store } from './store';

const log = makeLog('campaigns');

/** The list from before `donations/appeals` existed: share links only. Read once to start the new
 *  list and never written again, so going back to an older version finds its appeals intact. */
const KEY_LINKS = 'campaigns.links';
const KEY_CHOSEN = 'campaigns.chosen';

/** Fresh enough that a donation shows up on the progress bar within a minute or two, cheap
 *  enough that fifty phones at Maghrib cost one request per appeal. */
const TTL_MS = 60_000;
const RETRY_MS = 20_000;
const TIMEOUT_MS = 5_000;
/** A campaign's JSON is a couple of KB. Anything approaching this is not one. */
const MAX_BYTES = 256 * 1024;
/** Enough for a noticeboard, few enough that the page stays a prayer-times page. */
export const MAX_CHOSEN = 12;

// ── The link an admin pastes ─────────────────────────────────────────────────

export interface Link {
  /** Everything before the slug: an origin, plus the tunnel path Donations sits on. */
  base: string;
  slug: string;
}

/** The link as the admin typed it, which is what they need to see to recognise it again. */
export const linkUrl = (l: Link): string => `${l.base}/${l.slug}`;

/**
 * A Donations share link → the base and slug to ask for.
 *
 * The share link is what the Donations admin's "Copy link" button produces — the donor page
 * itself, `<publicBase>/<slug>` — because that is the thing a masjid already has in their
 * clipboard. Asking them to construct an API URL would be asking them to know we exist.
 *
 * `https` is required for anything on a public host, and the message says why rather than
 * saying "invalid": this link ends up on a phone that is not in the building, and an http link
 * on a page served over the tunnel is blocked by the browser as mixed content before it is
 * anything else. A private address is allowed through — a masjid testing on their LAN is doing
 * something reasonable — but it is flagged, because it will work for them and nobody else.
 */
export function parseShareLink(raw: string): { ok: true; link: Link } | { ok: false; error: string } {
  const text = (raw ?? '').trim();
  if (!text) return { ok: false, error: 'Paste the link to an appeal.' };

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: 'That doesn’t look like a link. Copy it from the appeal’s “Share” button in OpenMasjid Donations.' };
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, error: 'That link needs to start with https://.' };
  }
  // A username or password in a URL is never part of a share link, and forwarding one would
  // send a credential to a host chosen by whoever wrote the link.
  if (url.username || url.password) {
    return { ok: false, error: 'That link has a sign-in built into it, which we can’t use. Copy the plain share link.' };
  }
  if (url.protocol === 'http:' && !isPrivateHost(url.hostname)) {
    return {
      ok: false,
      error: 'That link needs to start with https://. Musallis open this app over the internet, and their phones will refuse a plain http link.',
    };
  }

  let parts: string[];
  try {
    parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return { ok: false, error: 'That link looks cut off or mistyped. Copy it again from the appeal’s “Share” button in OpenMasjid Donations.' };
  }
  const slug = parts.pop() ?? '';
  if (!slug) {
    return { ok: false, error: 'That’s the address of the Donations app itself, not of one appeal. Open the appeal and copy its share link.' };
  }
  // Donations' own slugs; anything else is a mistyped or truncated link rather than a campaign.
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(slug)) {
    return { ok: false, error: 'That link doesn’t point at an appeal. Copy it from the appeal’s “Share” button.' };
  }
  // The API lives beside the donor page, so whatever prefix Donations is mounted under is
  // carried through unchanged. Never assumed to be "/donations": the admin can rename it.
  const base = `${url.origin}${parts.length ? `/${parts.map(encodeURIComponent).join('/')}` : ''}`;
  return { ok: true, link: { base, slug } };
}

/** True when this link only resolves inside the building. Surfaced to the admin, never hidden. */
export const isLocalOnly = (l: Link): boolean => {
  try {
    const u = new URL(l.base);
    return u.protocol === 'http:' || isPrivateHost(u.hostname);
  } catch {
    return false;
  }
};

// ── What Donations serves ────────────────────────────────────────────────────

/**
 * Only the fields a tile needs, and every one of them optional.
 *
 * Donations' payload is much larger than this — preset amounts, Stripe publishable keys, thank
 * you pages, fee rules. None of it is ours, and parsing loosely is deliberate: a field added or
 * renamed on their side must not empty a masjid's appeals section on ours. `.catch(...)` on
 * each field means a surprising type degrades that one value rather than the whole response.
 */
const PublicCampaign = z
  .object({
    slug: z.string().max(200).optional().catch(undefined),
    title: z.string().max(300).optional().catch(undefined),
    type: z.string().max(40).optional().catch(undefined),
    description: z.string().max(4000).optional().catch(undefined),
    coverImage: z.string().max(2000).optional().catch(undefined),
    goalAmount: z.number().optional().catch(undefined),
    raised: z.number().optional().catch(undefined),
    currency: z.string().max(10).optional().catch(undefined),
    allowMonthly: z.boolean().optional().catch(undefined),
    masjidName: z.string().max(200).optional().catch(undefined),
    /** False when this appeal cannot currently take a donation, with Donations' own sentence
     *  in `readyReason`. We do not write our own — theirs is written for a donor. */
    ready: z.boolean().optional().catch(undefined),
    readyReason: z.string().max(500).optional().catch(undefined),
    /** A test-mode appeal takes no real money. The admin is told; see `AdminCampaign`. */
    testMode: z.boolean().optional().catch(undefined),
  })
  .passthrough();

/** A tile, as this app will serve it. Every field has already been through `PublicCampaign`
 *  and, where it becomes an attribute on a page, through `safeImage`. */
export interface Campaign {
  slug: string;
  title: string;
  type: string;
  description: string;
  coverImage: string;
  goalAmount: number;
  raised: number;
  currency: string;
  allowMonthly: boolean;
  masjidName: string;
  ready: boolean;
  readyReason: string;
  testMode: boolean;
}

/**
 * An image URL safe to put in a `src`.
 *
 * Cross-app content is untrusted content, whatever its provenance. `javascript:` and `data:`
 * are the two that matter, and a relative path is resolved against the DONATIONS base rather
 * than ours, since that is where it was written. Donations stores an uploaded picture as
 * `/uploads/…` from its OWN root, which behind the tunnel is `/donations`, not the hostname's.
 */
export function safeImage(raw: string | undefined, base: string): string {
  const v = (raw ?? '').trim();
  if (!v) return '';
  try {
    const u = new URL(v.startsWith('/uploads/') ? `${base}${v}` : v, `${base}/`);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

const clean = (s: string | undefined, max: number): string => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const money = (n: number | undefined): number => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : 0);

/** The one place another app's appeal becomes ours, whichever way it arrived. */
function toCampaign(c: z.infer<typeof PublicCampaign>, slug: string, base: string): Campaign {
  return {
    slug,
    title: clean(c.title, 120) || slug,
    type: clean(c.type, 40),
    description: clean(c.description, 300),
    coverImage: safeImage(c.coverImage, base),
    goalAmount: money(c.goalAmount),
    raised: money(c.raised),
    currency: /^[A-Za-z]{3}$/.test(c.currency ?? '') ? (c.currency as string).toUpperCase() : '',
    allowMonthly: c.allowMonthly === true,
    masjidName: clean(c.masjidName, 120),
    // Absent means yes. An older Donations that predates the field is working fine, and
    // defaulting to "not ready" would hide every appeal on it.
    ready: c.ready !== false,
    readyReason: clean(c.readyReason, 300),
    testMode: c.testMode === true,
  };
}

/** Why an appeal cannot take a donation, for the admin. Donations sends a code, not a sentence. */
export function describeNotReady(reason: string): string {
  switch (reason) {
    case 'no-account':
      return 'The payment account this appeal uses isn’t available. Choose another one for it in OpenMasjid Donations.';
    case 'not-configured':
      return 'Payments aren’t fully set up for this appeal. Finish setting them up in OpenMasjid Donations.';
    case 'unreachable':
      return 'OpenMasjid Donations couldn’t check whether this appeal can take payments just now. This usually clears on its own.';
    default:
      return 'This appeal isn’t accepting donations at the moment. Check it in OpenMasjid Donations.';
  }
}

// ── Why it did not work ──────────────────────────────────────────────────────

/**
 * Why a fetch produced no campaign.
 *
 * Seven different problems with seven different fixes. The first version of this collapsed all
 * of them into one sentence — "we couldn't reach this appeal" — and that is worse than useless
 * on a link the admin has just checked in their own browser: it names the one explanation they
 * have already ruled out and gives them nowhere to go. Whatever else is uncertain about another
 * app's availability, WHICH WAY it failed is something we know exactly.
 */
export type Problem =
  | { kind: 'dns'; host: string }
  | { kind: 'refused'; host: string }
  | { kind: 'tls'; host: string }
  | { kind: 'timeout'; host: string }
  | { kind: 'redirect'; to: string }
  | { kind: 'http'; status: number }
  | { kind: 'body' };

/** The admin's sentence: what happened, and what to do about it. Written for a volunteer. */
export function describeProblem(p: Problem): string {
  switch (p.kind) {
    case 'dns':
      return `This app can't look up "${p.host}" from inside your masjid's network, so it can't read the appeal. The link is fine in a browser on your phone because your phone looks it up on the internet — the server can't. Check that the box running OpenMasjidOS can reach the internet.`;
    case 'refused':
      return `Nothing answered at "${p.host}" when this app tried. Your own browser reaches it over the internet; this server has to as well, and something on the network is refusing the connection.`;
    case 'tls':
      return `The secure connection to "${p.host}" couldn't be verified. If you're using your own certificate rather than Cloudflare's, that's usually the cause.`;
    case 'timeout':
      return `"${p.host}" didn't answer in time. If OpenMasjid Donations is busy or restarting this clears on its own; if it keeps happening, the server may not have a route out to the internet and back.`;
    case 'redirect':
      return `That link was redirected somewhere this app won't follow (${p.to}). If there's a login page such as Cloudflare Access in front of your donation pages, this app can't get past it — appeals have to be publicly readable.`;
    case 'http':
      return p.status === 403 || p.status === 401
        ? `The donation page refused this app (HTTP ${p.status}). Something in front of it — a Cloudflare rule, or Access — is requiring a login that a public appeal shouldn't need.`
        : `The donation page answered with an error (HTTP ${p.status}) instead of the appeal.`;
    case 'body':
      return 'Something answered at that address, but it wasn’t an appeal. Check the link points at one appeal in OpenMasjid Donations — its own “Share” button gives you the right one.';
  }
}

/** The short technical line, for whoever can act on it. Shown under the sentence. */
export function problemDetail(p: Problem): string {
  switch (p.kind) {
    case 'dns':
      return `DNS lookup failed for ${p.host}`;
    case 'refused':
      return `connection refused by ${p.host}`;
    case 'tls':
      return `TLS verification failed for ${p.host}`;
    case 'timeout':
      return `no answer from ${p.host} within ${TIMEOUT_MS / 1000}s`;
    case 'redirect':
      return `redirected to ${p.to}`;
    case 'http':
      return `HTTP ${p.status}`;
    case 'body':
      return 'the reply was not an appeal';
  }
}

/** Node wraps a network failure in a TypeError with the real errno on `cause`. */
function classify(err: unknown, host: string): Problem {
  if (err && typeof err === 'object' && /^(Abort|Timeout)Error$/.test((err as { name?: string }).name ?? '')) return { kind: 'timeout', host };
  const cause = (err as { cause?: { code?: string } } | undefined)?.cause;
  const code = String(cause?.code ?? '');
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return { kind: 'dns', host };
  if (/^(CERT_|DEPTH_ZERO|UNABLE_TO_|SELF_SIGNED|ERR_TLS|EPROTO)/.test(code)) return { kind: 'tls', host };
  return { kind: 'refused', host };
}

/**
 * Identify ourselves.
 *
 * An unnamed client is what a WAF blocks first, and this request crosses the public internet to
 * the masjid's own Cloudflare hostname — there is genuinely something in the middle.
 */
const UA = 'OpenMasjidCompanion (+https://github.com/OpenMasjid-Solutions/OpenMasjidCompanion)';

/** Enough for a canonical-host or trailing-slash redirect; not enough to be a loop. */
const MAX_HOPS = 3;

/**
 * GET, following redirects by hand.
 *
 * The rest of this app sets `redirect: 'error'` (CLAUDE.md §13), and the REASON it does is that
 * every other outbound call presents `X-OpenMasjid-App-Secret` — following a redirect would
 * hand a credential to whatever host the redirect named. **This call presents nothing**: it is
 * the same anonymous GET any browser makes to a public donor page. Refusing a redirect outright
 * therefore buys no secrecy and breaks ordinary deployments — a canonical-host rule, a
 * trailing-slash normalisation, an http→https bump at the Cloudflare edge.
 *
 * So each hop is followed deliberately and re-checked. **Only the address the admin typed may
 * be a private one**; a redirect must land on public https. Otherwise a public link could bounce
 * us onto `192.168.x.x` and turn an admin's paste box into a port scanner.
 */
async function getFollowing(start: string, adminTyped: boolean): Promise<{ ok: true; res: Response; text: string } | { ok: false; problem: Problem }> {
  let url = start;
  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    const host = (() => {
      try {
        return new URL(url).hostname;
      } catch {
        return url;
      }
    })();

    // One deadline for the headers and the body together — see body.ts.
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url, {
        signal,
        // Manual, not 'follow': every hop is inspected before it is taken.
        redirect: 'manual',
        headers: { accept: 'application/json', 'user-agent': UA },
      });
    } catch (err) {
      return { ok: false, problem: classify(err, host) };
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return { ok: false, problem: { kind: 'http', status: res.status } };
      let next: URL;
      try {
        next = new URL(location, url);
      } catch {
        return { ok: false, problem: { kind: 'redirect', to: location.slice(0, 120) } };
      }
      // Two kinds of hop are allowed, and nothing else:
      //
      //  • SAME ORIGIN — a trailing-slash or path normalisation, and the commonest redirect
      //    there is. Safe by construction: it cannot reach a host we were not already talking
      //    to, so it is permitted even from the LAN address an admin may legitimately paste.
      //  • A PUBLIC HTTPS host — a canonical-hostname rule at the edge.
      //
      // What this refuses is the one that matters: a public link that bounces us onto
      // 192.168.x.x, which would turn the admin's paste box into a port scanner for the
      // masjid's own network.
      const sameOrigin = next.origin === new URL(url).origin;
      const publicHttps = next.protocol === 'https:' && !isPrivateHost(next.hostname);
      if (next.username || next.password || !(sameOrigin || publicHttps)) {
        return { ok: false, problem: { kind: 'redirect', to: `${next.protocol}//${next.hostname}` } };
      }
      url = next.toString();
      continue;
    }

    if (res.status === 404 || res.status === 410) return { ok: true, res, text: '' }; // gone; body unread
    if (!res.ok) return { ok: false, problem: { kind: 'http', status: res.status } };

    try {
      const body = await readBody(res, MAX_BYTES, signal);
      if (!body) return { ok: false, problem: { kind: 'body' } };
      return { ok: true, res, text: body.toString('utf8') };
    } catch (err) {
      return { ok: false, problem: classify(err, host) };
    }
  }
  void adminTyped;
  return { ok: false, problem: { kind: 'redirect', to: 'too many redirects' } };
}

/** A campaign, or the reason there isn't one. */
export interface FetchResult {
  load: Load<Campaign | null>;
  /** null when the fetch succeeded (including a definite "it's gone"). */
  problem: Problem | null;
}

/**
 * Fetch one appeal.
 *
 * Three outcomes, kept apart because they are three different screens:
 *
 *  - a campaign — it is there and this is it;
 *  - `loaded(null)` — Donations answered that it is **gone** (404: deleted, or made inactive).
 *    A settled answer, worth caching, and the admin is told the appeal no longer exists.
 *  - `KEEP` — we could not ask, with `problem` saying which of the seven ways. Never cached as
 *    "gone": a Donations container restarting while one phone happened to open the app must not
 *    delete a masjid's Ramadan appeal from the noticeboard for the rest of the TTL.
 */
export async function fetchCampaign(link: Link): Promise<FetchResult> {
  const url = `${link.base}/api/public/campaign/${encodeURIComponent(link.slug)}`;
  const got = await getFollowing(url, true);
  if (!got.ok) {
    log.debug(`${link.slug}: ${problemDetail(got.problem)}`);
    return { load: KEEP, problem: got.problem };
  }
  const res = got.res;
  if (res.status === 404 || res.status === 410) return { load: loaded(null), problem: null };

  try {
    const parsed = PublicCampaign.safeParse(JSON.parse(got.text)?.data);
    if (!parsed.success) {
      // Something is at that address answering, but it is not a campaign. Almost always a link
      // to the Donations app root, or to another app entirely.
      log.debug(`not a campaign payload at ${url}`);
      return { load: KEEP, problem: { kind: 'body' } };
    }
    return { load: loaded(toCampaign(parsed.data, link.slug, link.base)), problem: null };
  } catch {
    // Malformed JSON — an HTML error page from something in front of Donations, most often.
    return { load: KEEP, problem: { kind: 'body' } };
  }
}

// ── The Donations on this box ────────────────────────────────────────────────

/**
 * One appeal from `donations/appeals/list`. An appeal switched off in Donations arrives as
 * `{ id, slug, title, type, active: false }` and nothing else.
 *
 * `active` is the one field that fails SHUT: anything but a real `true` is treated as switched
 * off, because the cost of the other mistake is a hidden appeal on a congregation's phones.
 */
const FabricAppeal = z.object({
  id: z.string().min(1).max(200),
  slug: z.string().min(1).max(200),
  title: z.string().max(300).optional().catch(undefined),
  type: z.string().max(40).optional().catch(undefined),
  active: z.boolean().catch(false),
  description: z.string().max(4000).optional().catch(undefined),
  image: z.string().max(4000).optional().catch(undefined),
  url: z.string().max(4000).optional().catch(undefined),
  goalAmount: z.number().optional().catch(undefined),
  raised: z.number().optional().catch(undefined),
  allowMonthly: z.boolean().optional().catch(undefined),
  ready: z.boolean().optional().catch(undefined),
  readyReason: z.string().max(500).optional().catch(undefined),
  testMode: z.boolean().optional().catch(undefined),
});

const FabricList = z.object({
  v: z.literal(1),
  online: z.boolean(),
  publicBaseUrl: z.string().max(2000).catch(''),
  currency: z.string().max(10).optional().catch(undefined),
  truncated: z.boolean().catch(false),
  /** Rows are parsed one at a time, so a single odd one costs itself and not the list. */
  appeals: z.array(z.unknown()).max(1000),
});

interface Appeal {
  id: string;
  active: boolean;
  /** The donor page, or '' when there is no address a phone outside could open. */
  url: string;
  campaign: Campaign;
}

interface Feed {
  /** '' when Donations is not shared over the internet. */
  base: string;
  appeals: Appeal[];
  /** False when Donations had more than it sent, or sent a row we could not read. An appeal
   *  missing from a list like that has NOT been deleted. */
  complete: boolean;
}

/** An https address with no trailing slash, spelled the way `parseShareLink` spells a base. */
function publicHttps(raw: string | undefined): string {
  try {
    const u = new URL(raw ?? '');
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function parseFeed(raw: unknown): Feed | null {
  const r = FabricList.safeParse(raw);
  if (!r.success) return null;
  const base = r.data.online ? publicHttps(r.data.publicBaseUrl) : '';
  const appeals: Appeal[] = [];
  for (const item of r.data.appeals) {
    const row = FabricAppeal.safeParse(item);
    if (!row.success) continue;
    const a = row.data;
    appeals.push({
      id: a.id,
      active: a.active,
      url: base && publicHttps(a.url),
      campaign: toCampaign({ ...a, coverImage: a.image, currency: r.data.currency }, a.slug, base),
    });
  }
  return { base, appeals, complete: !r.data.truncated && appeals.length === r.data.appeals.length };
}

const NOT_SHARED =
  'Donations isn’t shared over the internet yet, so nobody can open these appeals yet. Turn it on for Donations in OpenMasjidOS. Your choices are saved and will appear by themselves.';

/** Donations is not on this box, or is too old to share its appeals. The platform gives the same
 *  answer for both, so one sentence has to cover both. A settled answer, not an outage. */
const ABSENT = new Set(['not_granted', 'target_not_installed']);

/**
 * What the admin is told when the list could not be read.
 *
 * `BrokerFailure.admin` is not used: those sentences are about Display and prayer times.
 */
export function describeSource(f: Pick<BrokerFailure, 'code' | 'retryable'>): string {
  if (ABSENT.has(f.code)) return 'To choose appeals here, install OpenMasjid Donations on this box, or update it if you already have it.';
  if (f.code === 'not_embedded') return 'This app isn’t running under OpenMasjidOS, so appeals are added by link.';
  if (f.code === 'target_unreachable') return 'OpenMasjid Donations isn’t running just now. Check it in your OpenMasjidOS dashboard. We’ll keep trying.';
  if (f.code === 'unreachable') return 'We couldn’t reach OpenMasjidOS to ask for your appeals. We’ll keep trying.';
  if (f.retryable) return 'OpenMasjid Donations isn’t answering just now. We’ll keep trying.';
  return 'OpenMasjid Donations sent something this app doesn’t understand. Updating both apps usually fixes this.';
}

// ── The masjid's list ────────────────────────────────────────────────────────

/** What the admin chose: an appeal in the Donations on this box, or a link to one elsewhere. */
export type Choice = { id: string } | { link: Link };

/** What makes two choices the same one. */
export const choiceKey = (c: Choice): string => ('id' in c ? `id:${c.id}` : linkUrl(c.link));

/** What a musalli's phone is given. No health, no reasons, no test-mode flag — those are the
 *  admin's business, and a tile is either shown or it is not. */
export interface PublicTile {
  slug: string;
  title: string;
  description: string;
  coverImage: string;
  goalAmount: number;
  raised: number;
  currency: string;
  allowMonthly: boolean;
  /** Where the giving happens. Opened in a new tab so an installed app hands off and comes back. */
  href: string;
}

export type Health = 'ok' | 'gone' | 'off' | 'unreachable';

/** One row of the admin's list, and the truth about it. */
export interface AdminCampaign {
  /** The appeal's id in Donations, or '' for a pasted link (whose identity is `url`). */
  id: string;
  /** The donor page. '' when Donations has no public address for it yet. */
  url: string;
  title: string;
  health: Health;
  /** Would this be on a phone, if it is chosen? */
  canShow: boolean;
  /** Set when the appeal exists but cannot take a donation right now. */
  notReady: string;
  /** It is Donations' payment setup that is missing, so the panel links there. */
  needsPayments: boolean;
  /** When `health` is 'unreachable': what actually went wrong, in plain words. */
  why: string;
  /** The same thing in one technical line, for whoever can act on it. */
  detail: string;
  testMode: boolean;
  localOnly: boolean;
  goalAmount: number;
  raised: number;
  currency: string;
}

export interface AdminView {
  /** Why the appeals on this box could not be listed or opened. `code` is '' when all is well. */
  source: { code: string; message: string };
  /** Chosen, in the order phones show them. */
  items: AdminCampaign[];
  /** In Donations and switched on there, but not chosen. */
  available: AdminCampaign[];
  /** Donations has more appeals than it could list. */
  truncated: boolean;
  max: number;
}

export class Campaigns {
  private chosen: Choice[];
  /** `null` is a settled "there is no Donations to ask", which must not keep old tiles up. */
  private readonly feed = new Cached<Feed | null>(() => this.fetchFeed(), TTL_MS, TTL_MS);
  /** Why the last list failed; null when it worked. */
  private failure: BrokerFailure | null = null;
  /** The choice has changed and Donations has not heard yet. */
  private untold = false;
  /** One cache per link, keyed by the full URL so re-pasting a link under a different base is a
   *  different entry rather than a silently shared one. */
  private cache = new Map<string, Cached<Campaign | null>>();
  /** The last reason a link did not load, keyed the same way. Not in `Cached` because it is
   *  about the ATTEMPT, and `Cached` deliberately only remembers values. */
  private problems = new Map<string, Problem | null>();

  constructor(private readonly store: Store) {
    this.chosen = this.read();
  }

  private read(): Choice[] {
    const saved = this.store.getJson<unknown>(KEY_CHOSEN, null);
    const old = this.store.getJson<unknown>(KEY_LINKS, []);
    const raw: unknown[] = Array.isArray(saved) ? saved : Array.isArray(old) ? old.map((link: unknown) => ({ link })) : [];
    const out: Choice[] = [];
    for (const item of raw) {
      const { id, link } = (item ?? {}) as { id?: unknown; link?: unknown };
      if (typeof id === 'string' && id) out.push({ id });
      else if (typeof link === 'string') {
        const r = parseShareLink(link);
        if (r.ok) out.push({ link: r.link });
      }
    }
    return out.slice(0, MAX_CHOSEN);
  }

  /** The choices as stored, in order. */
  list(): Choice[] {
    return [...this.chosen];
  }

  /** The appeals on this box that we show. Donations names us beside them, and warns before one is
   *  hidden or deleted. An older Donations ignores it. */
  private using(): string[] {
    return this.chosen.flatMap((c) => ('id' in c ? [c.id] : []));
  }

  /**
   * Replace the whole ordered list.
   *
   * Whole-list rather than add/remove/move, because the order IS the setting and three
   * endpoints that each mutate it would need to agree about what happens when two of them race.
   */
  set(chosen: Choice[]): void {
    const before = this.using();
    this.save(chosen.slice(0, MAX_CHOSEN));
    // A link pasted for an appeal on this very box is the same appeal, so it becomes one now
    // rather than at the next poll — but only on the word of a list that is current.
    const feed = this.failure ? null : this.feed.peek().value;
    if (feed) this.adoptLinks(feed);
    // Tell Donations now: once nothing is chosen, nothing else would ever ask again.
    const after = this.using();
    if (after.length !== before.length || after.some((id) => !before.includes(id))) {
      this.untold = true;
      this.feed.invalidate();
    }
  }

  private save(chosen: Choice[]): void {
    this.chosen = chosen;
    this.store.setJson(KEY_CHOSEN, chosen.map((c) => ('id' in c ? c : { link: linkUrl(c.link) })));
    // Drop caches for links that are no longer listed, so removing and re-adding an appeal
    // re-checks it rather than showing whatever was last seen.
    const live = new Set(chosen.map(choiceKey));
    for (const key of [...this.cache.keys()]) if (!live.has(key)) this.cache.delete(key);
    for (const key of [...this.problems.keys()]) if (!live.has(key)) this.problems.delete(key);
  }

  private async fetchFeed(): Promise<Load<Feed | null>> {
    const using = this.using();
    const res = await brokerCall('donations', 'appeals', 'list', { using }, parseFeed);
    if (!res.ok) {
      this.failure = res.failure;
      return ABSENT.has(res.failure.code) ? loaded(null) : KEEP;
    }
    this.failure = null;
    // Not if the choice changed while we were asking: that one still has to be told.
    if (using.join('\n') === this.using().join('\n')) this.untold = false;
    this.adoptLinks(res.data);
    return loaded(res.data);
  }

  /**
   * Turn a saved link to an appeal on this box into that appeal.
   *
   * This is how a masjid that pasted links before `donations/appeals` existed moves over: with no
   * step to take, in the same order. Only an exact match on BOTH the address Donations reports
   * for itself and the slug counts. Anything else stays a link and goes on working as one.
   */
  private adoptLinks(feed: Feed): void {
    if (!feed.base) return;
    const ids = new Map(feed.appeals.map((a) => [a.campaign.slug, a.id]));
    const next = new Map<string, Choice>();
    let changed = false;
    for (const c of this.chosen) {
      const id = 'link' in c && c.link.base === feed.base ? ids.get(c.link.slug) : undefined;
      const choice = id ? { id } : c;
      if (id) changed = true;
      if (!next.has(choiceKey(choice))) next.set(choiceKey(choice), choice);
    }
    if (!changed) return;
    this.save([...next.values()]);
    log.info('saved appeal links now follow OpenMasjid Donations directly');
  }

  private entryFor(link: Link): Cached<Campaign | null> {
    const key = linkUrl(link);
    let c = this.cache.get(key);
    if (!c) {
      c = new Cached<Campaign | null>(async () => {
        const r = await fetchCampaign(link);
        this.problems.set(key, r.problem);
        return r.load;
      }, TTL_MS, RETRY_MS);
      this.cache.set(key, c);
    }
    return c;
  }

  /** Force a re-check of everything — the admin has just fixed something in Donations. */
  async refresh(): Promise<void> {
    this.feed.invalidate();
    for (const c of this.chosen) if ('link' in c) this.entryFor(c.link).invalidate();
    await this.rows();
  }

  /** Everything chosen, in order, as the admin's row and (when it can be shown) the phone's tile.
   *  Never throws. */
  private async rows(): Promise<{ feed: Feed | null | undefined; rows: { admin: AdminCampaign; tile: PublicTile | null }[] }> {
    // First, because it may turn some of the links into ids.
    const feed = (await this.feed.get()).value;
    const rows = await Promise.all(this.chosen.map((c) => ('id' in c ? this.fabricRow(c.id, feed) : this.linkRow(c.link))));
    return { feed, rows };
  }

  private fabricRow(id: string, feed: Feed | null | undefined) {
    const a = feed?.appeals.find((x) => x.id === id);
    if (a) return row({ id, url: a.url, health: a.active ? 'ok' : 'off' }, a.campaign);
    if (feed?.complete) return row({ id, health: 'gone' }, null);
    const why = feed
      ? 'OpenMasjid Donations didn’t include this appeal in its list, so we can’t show it just now. Your choice is saved.'
      : 'We can’t read this appeal until OpenMasjid Donations answers. Your choice is saved.';
    return row({ id, health: 'unreachable', why }, null);
  }

  private async linkRow(link: Link) {
    const url = linkUrl(link);
    const { value, at } = await this.entryFor(link).get();
    // A value we have never had AND a live failure is "unreachable". A value that loaded and
    // came back null is "gone" — the two must not merge, and neither may borrow the other's
    // explanation.
    const health: Health = value ? 'ok' : at > 0 ? 'gone' : 'unreachable';
    const problem = health === 'unreachable' ? this.problems.get(url) : null;
    return row(
      {
        url,
        title: link.slug,
        health,
        why: problem ? describeProblem(problem) : '',
        detail: problem ? problemDetail(problem) : '',
        localOnly: isLocalOnly(link),
      },
      value ?? null,
    );
  }

  /**
   * The tiles a musalli sees.
   *
   * Dropped: an appeal that is gone, switched off, or **not ready** to take a donation, and every
   * appeal on this box while Donations has no public address. All leave silently and are named
   * loudly in the admin panel — a tile that leads nowhere has spent the one tap a musalli was
   * going to give it, and a QR code on a noticeboard is not a place to find that out.
   *
   * A test-mode appeal is NOT dropped. The masjid chose to feature it, Donations' own page
   * badges it clearly, and the admin is warned here — deciding for them would be a step too far.
   */
  async publicTiles(): Promise<PublicTile[]> {
    if (this.chosen.length === 0) {
      // Nothing to show, so nothing to ask, unless Donations still thinks otherwise.
      if (this.untold) void this.feed.get();
      return [];
    }
    return (await this.rows()).rows.flatMap((r) => (r.tile ? [r.tile] : []));
  }

  /** The admin's screen: what is chosen, what else there is, and every reason something is hidden. */
  async adminView(): Promise<AdminView> {
    const { feed, rows } = await this.rows();
    const ids = new Set(this.chosen.map((c) => ('id' in c ? c.id : '')));
    let source = { code: '', message: '' };
    if (this.failure) {
      const kept = feed ? ' Until then, phones keep showing the last appeals it sent.' : '';
      source = { code: this.failure.code, message: describeSource(this.failure) + kept };
    } else if (feed && !feed.base && feed.appeals.length > 0) source = { code: 'not_shared', message: NOT_SHARED };
    return {
      source,
      items: rows.map((r) => r.admin),
      available: (feed?.appeals ?? [])
        .filter((a) => a.active && !ids.has(a.id))
        .map((a) => row({ id: a.id, url: a.url, health: 'ok' }, a.campaign).admin),
      truncated: feed?.complete === false,
      max: MAX_CHOSEN,
    };
  }
}

/** One appeal, as the admin's row and the phone's tile. Built together so that what the panel
 *  says is showing and what a phone gets can never disagree. */
function row(at: Partial<AdminCampaign> & { health: Health }, c: Campaign | null): { admin: AdminCampaign; tile: PublicTile | null } {
  const url = at.url ?? '';
  const canShow = at.health === 'ok' && !!c?.ready && !!url;
  return {
    admin: {
      id: '',
      why: '',
      detail: '',
      localOnly: false,
      ...at,
      url,
      title: c?.title ?? at.title ?? 'An appeal from Donations',
      canShow,
      notReady: at.health === 'ok' && c && !c.ready ? describeNotReady(c.readyReason) : '',
      needsPayments: at.health === 'ok' && !!c && !c.ready && c.readyReason === 'not-configured',
      testMode: c?.testMode === true,
      goalAmount: c?.goalAmount ?? 0,
      raised: c?.raised ?? 0,
      currency: c?.currency ?? '',
    },
    tile:
      canShow && c
        ? {
            slug: c.slug,
            title: c.title,
            description: c.description,
            coverImage: c.coverImage,
            goalAmount: c.goalAmount,
            raised: c.raised,
            currency: c.currency,
            allowMonthly: c.allowMonthly,
            href: url,
          }
        : null,
  };
}
