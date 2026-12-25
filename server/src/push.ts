// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * push.ts — prayer notifications, self-hosted end to end.
 *
 * No third-party push relay, no account, no analytics service. This app generates its own
 * VAPID keypair on first boot and talks straight to whatever push service the musalli's
 * browser nominated (Google's, Apple's, Mozilla's). The masjid's box is the only server in the
 * loop that knows anything.
 *
 * **WHAT IS STORED ABOUT A MUSALLI, IN FULL** (CLAUDE.md §9): the push endpoint URL, the two
 * keys needed to encrypt to it, which prayers they chose, whether they want the adhan and/or
 * N minutes before the jamā'ah, and two timestamps. That is the whole row. No name, no phone,
 * no IP, no history of what they opened. The admin is shown a COUNT and never a list — there
 * is no endpoint in this app that returns one.
 *
 * The endpoint is treated as a pseudo-identifier: it is never logged in full, only as a host
 * plus a short hash, which is enough to correlate failures without writing down who.
 *
 * **The VAPID private key is the one secret that belongs on the data volume.** Unlike
 * `OPENMASJID_APP_SECRET` (which the platform rotates and re-injects), this is *our own*
 * long-lived identity toward the push services: regenerating it silently invalidates every
 * subscription in the masjid, and every phone goes quiet with nothing to explain why. It is
 * never logged and never sent to a browser — only the public half is.
 */
import crypto from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import webpush, { type PushSubscription as WebPushSubscription } from 'web-push';
import { z } from 'zod';
import { isPrivateHost } from './fabric';
import { makeLog } from './logger';
import type { Store } from './store';

const log = makeLog('push');

const KEY_VAPID = 'push.vapid';

/** The five daily jamā'āt. */
export const PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const;
export type Prayer = (typeof PRAYERS)[number];

/**
 * What a musalli can ask to be reminded about.
 *
 * Jumu'ah is its OWN choice rather than riding on Dhuhr, because on a Friday it is not Dhuhr:
 * it is at a different time, it is the prayer people plan their week around, and a masjid may
 * hold two or three of them hours apart. Somebody who wants no Dhuhr reminder on a Tuesday may
 * very much want one for the Jumu'ah they attend.
 */
export const NOTIFIABLE = [...PRAYERS, 'jumuah'] as const;
export type Notifiable = (typeof NOTIFIABLE)[number];

/**
 * A ceiling on how many Jumu'ah jamā'āt may be chosen between.
 *
 * **16, because that is what `timetable.ts` accepts from Display** (`jumuah: z.array(...).max(16)`).
 * A smaller number here would not be a safety margin: it would mean a masjid's later jamā'āt
 * could never be notified, and a tap on one in the picker would fail the whole save with nothing
 * on screen to say why.
 */
export const MAX_JUMUAH = 16;

export const NAMES: Record<Prayer, string> = {
  fajr: 'Fajr',
  dhuhr: 'Dhuhr',
  asr: 'Asr',
  maghrib: 'Maghrib',
  isha: 'Isha',
};

/** How early a "before the jamā'ah" reminder may be set. An hour is already generous; more
 *  would be a reminder about a prayer that is not the next one. */
export const MAX_LEAD_MIN = 60;

/** A ceiling on stored subscriptions, so a broken client looping on subscribe cannot fill a
 *  Pi's disk. The admin is told when it is reached — silently dropping the next musalli's
 *  subscription would be a bug nobody could see. */
export const MAX_SUBSCRIPTIONS = 5000;

/**
 * Of those, how many may be phones no notification has reached yet.
 *
 * Anybody holding the public link can sign up an address, so an address is only a claim until its
 * push service has accepted something. A real phone stops counting here at its first reminder.
 */
export const MAX_UNPROVEN = 1000;

/** Give up on an address after this many misses in a row — but only when it has ALSO been silent
 *  for a day (never reached) or a month (reached before), so a push service having a bad evening
 *  costs nobody their reminders. */
export const PRUNE_MISSES = 5;
const NEVER_REACHED_MS = 24 * 60 * 60_000;
const NOT_REACHED_MS = 30 * 24 * 60 * 60_000;

// ── What a phone sends us ────────────────────────────────────────────────────

/**
 * Carry a pre-Jumu'ah subscription forward rather than silencing it.
 *
 * Before Jumu'ah had its own switch, a Friday reminder came from the Dhuhr choice — the
 * scheduler used the day's Dhuhr jamā'ah whether or not Jumu'ah was held. Now Jumu'ah stands in
 * for Dhuhr on that day, so a stored row that asks for Dhuhr and knows nothing about Jumu'ah
 * would get **nothing at all at midday on a Friday**, silently, having been reminded every week
 * until the update.
 *
 * `jumuah === undefined` is the reliable signal: every version of the app that knows about the
 * field sends it, as `null` or a list. So an absent field means an old row, and an old row that
 * wanted Dhuhr wanted the midday jamā'ah — which on a Friday is Jumu'ah.
 */
function carryForward(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const r = raw as Record<string, unknown>;
  if (r.jumuah !== undefined) return raw;
  if (!Array.isArray(r.prayers) || !r.prayers.includes('dhuhr') || r.prayers.includes('jumuah')) return raw;
  return { ...r, prayers: [...r.prayers, 'jumuah'] };
}

export const PrefsSchema = z.preprocess(carryForward, z.object({
  /** Which prayers, Jumu'ah included. An empty list is legitimate — it is how someone turns
   *  everything off without unsubscribing, and the scheduler simply never has anything to send
   *  them. */
  prayers: z.array(z.enum(NOTIFIABLE)).max(NOTIFIABLE.length),
  /**
   * WHICH Jumu'ah, by position: 0 is the first the masjid holds that day, 1 the second.
   *
   * `null` means every one of them, and it is the default — including for every subscription
   * written before this field existed, which is what keeps those phones behaving as they did.
   *
   * Position rather than the masjid's own label, because a label is editable text ("1st
   * Jumu'ah" → "Early Jumu'ah") and a stored preference that silently stops matching is worse
   * than one that is a little blunt. Position is also what somebody means when they say "I go
   * to the second one".
   *
   * Only consulted when 'jumuah' is in `prayers`.
   */
  jumuah: z.array(z.number().int().min(0).max(MAX_JUMUAH - 1)).max(MAX_JUMUAH).nullable().default(null),
  /** At the adhan. */
  adhan: z.boolean(),
  /** N minutes before the jamā'ah; 0 = at the jamā'ah itself. Null = not wanted. */
  beforeIqamah: z.number().int().min(0).max(MAX_LEAD_MIN).nullable(),
  /**
   * Occasional notices from the masjid — a funeral, a closure, a changed jamā'ah.
   *
   * **A separate choice from the prayer reminders**, because they are a different thing: a
   * musalli who unticked every prayer wants silence at prayer times, not to be unreachable
   * when the masjid has something to say. Broadcasting to them anyway on the grounds that they
   * "opted into notifications" would be the kind of reasoning that trains people to block a
   * site.
   *
   * Defaults to true, which also makes it the right value for every subscription written
   * before this field existed — those rows parse as opted in, which is what somebody who
   * signed up for reminders from their masjid would expect.
   */
  announcements: z.boolean().default(true),
}));
export type Prefs = z.infer<typeof PrefsSchema>;

/**
 * Could this be a real push service's address?
 *
 * The endpoint arrives from anybody who can open the public page, and this server later POSTs to
 * it. Unchecked, that is a stranger choosing which machine on the masjid's own network we talk to.
 * Every real push service is public https. A public NAME that resolves to a private address is
 * caught at connect time instead — see `publicOnly`.
 */
export function isPushEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !isPrivateHost(u.hostname);
  } catch {
    return false;
  }
}

export const SubscribeSchema = z.object({
  subscription: z.object({
    endpoint: z.string().url().max(1000).refine(isPushEndpoint, 'not a push service address'),
    keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  }),
  prefs: PrefsSchema,
});
export type SubscribeBody = z.infer<typeof SubscribeSchema>;

export interface Row {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  prefs: Prefs;
  /** ms epoch through which this subscription has already been sent everything it is due.
   *  The scheduler's whole idempotency rests on this one number. */
  sentThrough: number;
  /** It answered last time. These are served first, so an address that has never answered, or has
   *  stopped, can only ever keep others like itself waiting. */
  proven: boolean;
  /** Sends in a row that went unanswered. */
  misses: number;
}

/**
 * How an endpoint appears in a log.
 *
 * The host tells you which push service is failing, which is the only operationally useful
 * part; the hash lets two lines be recognised as the same phone without writing down which
 * phone. The full endpoint is a pseudo-identifier and never appears anywhere.
 */
export function safeEndpoint(endpoint: string): string {
  const hash = crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 8);
  try {
    return `${new URL(endpoint).host}#${hash}`;
  } catch {
    return `?#${hash}`;
  }
}

// ── The store ────────────────────────────────────────────────────────────────

export class Subscriptions {
  constructor(private readonly store: Store) {
    this.store.db.exec(`
      CREATE TABLE IF NOT EXISTS push_subs (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        endpoint     TEXT NOT NULL UNIQUE,
        p256dh       TEXT NOT NULL,
        auth         TEXT NOT NULL,
        prefs        TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        sent_through INTEGER NOT NULL DEFAULT 0,
        last_ok      INTEGER NOT NULL DEFAULT 0,
        misses       INTEGER NOT NULL DEFAULT 0
      );
    `);
    // Added after 0.3.0; a table created before then does not have it.
    const columns = this.store.db.pragma('table_info(push_subs)') as { name: string }[];
    if (!columns.some((c) => c.name === 'misses')) {
      this.store.db.exec('ALTER TABLE push_subs ADD COLUMN misses INTEGER NOT NULL DEFAULT 0');
    }
  }

  /**
   * Add or update, keyed on the endpoint.
   *
   * Re-posting the same endpoint UPDATES rather than duplicating: a browser hands back the
   * same endpoint every time the same phone subscribes, and a musalli who changes their
   * choices is the ordinary case, not a new subscriber.
   *
   * `sent_through` is set to now on insert so a phone that subscribes at 19:00 does not
   * immediately receive everything it "missed" since midnight.
   */
  put(body: SubscribeBody, now = Date.now()): { ok: true } | { ok: false; reason: 'full' } {
    if (!this.has(body.subscription.endpoint) && this.isFull() && !this.makeRoom()) return { ok: false, reason: 'full' };

    this.store.db
      .prepare(
        `INSERT INTO push_subs (endpoint, p256dh, auth, prefs, created_at, sent_through)
         VALUES (@endpoint, @p256dh, @auth, @prefs, @now, @now)
         ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, prefs = excluded.prefs`,
      )
      .run({
        endpoint: body.subscription.endpoint,
        p256dh: body.subscription.keys.p256dh,
        auth: body.subscription.keys.auth,
        prefs: JSON.stringify(body.prefs),
        now,
      });
    return { ok: true };
  }

  has(endpoint: string): boolean {
    return !!this.store.db.prepare('SELECT 1 FROM push_subs WHERE endpoint = ?').get(endpoint);
  }

  private isFull(): boolean {
    const { n } = this.store.db.prepare('SELECT COUNT(*) AS n FROM push_subs WHERE last_ok = 0').get() as { n: number };
    return n >= MAX_UNPROVEN || this.count() >= MAX_SUBSCRIPTIONS;
  }

  /** Drop the worst address that has been tried and has never once answered, so a flood of fakes
   *  cannot hold the door shut on real phones for longer than one round of reminders. */
  private makeRoom(): boolean {
    return (
      this.store.db
        .prepare('DELETE FROM push_subs WHERE id = (SELECT id FROM push_subs WHERE last_ok = 0 AND misses > 0 ORDER BY misses DESC, id LIMIT 1)')
        .run().changes > 0
    );
  }

  /** Clear out addresses that have stopped answering. Returns how many. */
  pruneSilent(now: number): number {
    return this.store.db
      .prepare(
        `DELETE FROM push_subs WHERE misses >= @misses
           AND ((last_ok = 0 AND created_at < @never) OR (last_ok > 0 AND last_ok < @lately))`,
      )
      .run({ misses: PRUNE_MISSES, never: now - NEVER_REACHED_MS, lately: now - NOT_REACHED_MS }).changes;
  }

  remove(endpoint: string): void {
    this.store.db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(endpoint);
  }

  count(): number {
    const r = this.store.db.prepare('SELECT COUNT(*) AS n FROM push_subs').get() as { n: number };
    return r.n;
  }

  /** One subscription's stored preferences, so a returning phone can show its own switches
   *  as it left them rather than as the defaults. */
  prefsFor(endpoint: string): Prefs | null {
    const row = this.store.db.prepare('SELECT prefs FROM push_subs WHERE endpoint = ?').get(endpoint) as { prefs: string } | undefined;
    if (!row) return null;
    const parsed = PrefsSchema.safeParse(JSON.parse(row.prefs));
    return parsed.success ? parsed.data : null;
  }

  all(): Row[] {
    const rows = this.store.db.prepare('SELECT id, endpoint, p256dh, auth, prefs, sent_through, last_ok, misses FROM push_subs').all() as {
      id: number;
      endpoint: string;
      p256dh: string;
      auth: string;
      prefs: string;
      sent_through: number;
      last_ok: number;
      misses: number;
    }[];
    const out: Row[] = [];
    for (const r of rows) {
      const parsed = PrefsSchema.safeParse(JSON.parse(r.prefs));
      // A row whose preferences no longer parse is skipped, not deleted: a build that
      // renamed a field should go quiet for that phone, not throw its subscription away.
      if (!parsed.success) continue;
      out.push({ id: r.id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth, prefs: parsed.data, sentThrough: r.sent_through, proven: r.last_ok > 0 && r.misses === 0, misses: r.misses });
    }
    return out;
  }

  /** Move the window on for phones that had nothing due — nearly all of them, on nearly every
   *  tick — in one transaction rather than one write per phone. */
  markIdle(ids: number[], through: number): void {
    const stmt = this.store.db.prepare('UPDATE push_subs SET sent_through = ? WHERE id = ?');
    this.store.db.transaction(() => {
      for (const id of ids) stmt.run(through, id);
    })();
  }

  /** Did it answer? Separate from the window below, because an announcement says something about
   *  the phone and nothing about which prayer reminders it has had. */
  markOutcome(id: number, at: number, ok: boolean): void {
    this.store.db
      .prepare(ok ? 'UPDATE push_subs SET misses = 0, last_ok = @at WHERE id = @id' : 'UPDATE push_subs SET misses = misses + 1 WHERE id = @id')
      .run(ok ? { id, at } : { id });
  }

  markSent(id: number, through: number, ok: boolean): void {
    this.store.db.prepare('UPDATE push_subs SET sent_through = ? WHERE id = ?').run(through, id);
    this.markOutcome(id, through, ok);
  }
}

// ── Keys ─────────────────────────────────────────────────────────────────────

export interface Vapid {
  publicKey: string;
  privateKey: string;
}

/**
 * This app's VAPID keypair, created once and kept for the life of the data volume.
 *
 * Regenerating it invalidates every subscription in the masjid at once — every phone simply
 * stops receiving, with nothing on any screen to explain it — so it is generated exactly once
 * and never rotated on our own initiative.
 */
export function vapidKeys(store: Store): Vapid {
  const held = store.getJson<Partial<Vapid>>(KEY_VAPID, {});
  if (held.publicKey && held.privateKey) return { publicKey: held.publicKey, privateKey: held.privateKey };
  const fresh = webpush.generateVAPIDKeys();
  store.setJson(KEY_VAPID, fresh);
  // The PUBLIC half only. The private key never reaches a log, on any level.
  log.info(`generated this app's VAPID keypair (public ${fresh.publicKey.slice(0, 12)}…)`);
  return fresh;
}

// ── Sending ──────────────────────────────────────────────────────────────────

export type SendOutcome = 'sent' | 'gone' | 'failed';

export interface Notification {
  title: string;
  body: string;
  /** Collapses re-delivery: the same prayer on the same day replaces rather than stacks. */
  tag: string;
  /** Where `notificationclick` should land. Absolute, from the platform's public URL. */
  url: string;
}

/**
 * How long one push may take, start to finish.
 *
 * Push services answer in well under a second. The scheduler waits for every send before it can
 * run again, so without a ceiling one address that accepts the connection and then says nothing
 * silences the whole masjid until somebody restarts the app.
 */
export const SEND_TIMEOUT_MS = 10_000;

/**
 * A DNS lookup that refuses to answer with a private address.
 *
 * `isPushEndpoint` can only judge the name. A public name may still point at 192.168.1.1, and may
 * start to after we stored it, so the check that counts is on the address being connected to.
 */
export function publicOnly(resolve: typeof dns.lookup = dns.lookup): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true }, (err, found) => {
      if (err) return callback(err, '');
      const bad = found.length === 0 || found.some((a) => isPrivateHost(a.address));
      if (bad) return callback(new Error('the push address is not on the public internet'), '');
      if (options.all) return callback(null, found);
      return callback(null, found[0].address, found[0].family);
    });
  };
}
const lookup = publicOnly();

/** POST it and report the status, within the deadline. The body is discarded unread: nothing in
 *  it is used, and its size is up to whoever is on the other end. */
function post(req: webpush.RequestDetails, timeoutMs: number, allowPrivate: boolean): Promise<number> {
  return new Promise((resolve, reject) => {
    const out = https.request(
      req.endpoint,
      { method: req.method, headers: req.headers, signal: AbortSignal.timeout(timeoutMs), ...(allowPrivate ? {} : { lookup }) },
      (res) => {
        res.on('error', () => undefined); // the deadline passing mid-body; we have the status
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    out.on('error', reject);
    out.end(req.body);
  });
}

/**
 * Deliver one notification.
 *
 * **404 and 410 mean the subscription is dead** — the phone was wiped, the browser data
 * cleared, the app uninstalled — and the row is pruned immediately by the caller. Anything
 * else is a transient failure and the subscription is kept: a push service having a bad ten
 * minutes must not empty a masjid's subscriber list. An address that could never have been a push
 * service — stored before sign-ups were checked — is 'gone' too, which clears it out.
 *
 * `web-push` signs and encrypts; the request itself is ours, because its own has no overall
 * deadline and keeps whatever the other end sends back. `opts` is for tests, whose push service is
 * necessarily on this machine.
 */
export async function sendOne(
  vapid: Vapid,
  row: Pick<Row, 'endpoint' | 'p256dh' | 'auth'>,
  payload: Notification,
  subject: string,
  opts: { timeoutMs?: number; allowPrivate?: boolean } = {},
): Promise<SendOutcome> {
  if (!opts.allowPrivate && !isPushEndpoint(row.endpoint)) return 'gone';
  const sub: WebPushSubscription = { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } };
  try {
    const req = webpush.generateRequestDetails(sub, JSON.stringify(payload), {
      vapidDetails: { subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      TTL: 600, // ten minutes: a prayer reminder that arrives late is worse than not at all
    });
    const status = await post(req, opts.timeoutMs ?? SEND_TIMEOUT_MS, !!opts.allowPrivate);
    if (status >= 200 && status < 300) return 'sent';
    if (status === 404 || status === 410) return 'gone';
    log.debug(`push to ${safeEndpoint(row.endpoint)} failed with ${status}`);
  } catch (err) {
    log.debug(`push to ${safeEndpoint(row.endpoint)} failed: ${err instanceof Error ? err.name : 'unknown'}`);
  }
  return 'failed';
}

/** How long the masjid must wait between announcements. Not a policy about how much a masjid
 *  may say to its own congregation — it is an accident guard, so a double-tap or a retried
 *  request cannot send the same notice to everyone twice. */
export const ANNOUNCE_COOLDOWN_MS = 60_000;

/** As long as a notification body can be before a lock screen truncates it anyway. */
export const ANNOUNCE_MAX_CHARS = 200;

/**
 * The `sub:` claim on the VAPID token — a contact for whoever runs the push service, should
 * they need to reach whoever is sending. A URL is what the spec wants and what we have; the
 * masjid's own public address is more useful to them than an address of ours.
 */
export function vapidSubject(publicUrl: string): string {
  try {
    const u = new URL(publicUrl);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
  } catch {
    /* not configured yet */
  }
  return 'https://github.com/OpenMasjid-Solutions/OpenMasjidCompanion';
}
