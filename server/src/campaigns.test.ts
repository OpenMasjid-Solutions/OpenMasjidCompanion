// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * Appeals: the link an admin pastes, and what happens when the app on the other end misbehaves.
 *
 * Two things here are worth more than the rest of the file:
 *
 *  - **"Gone" and "could not ask" must never collapse into each other.** A Donations container
 *    restarting while one phone happens to open the app must not delete a masjid's Ramadan
 *    appeal from the noticeboard, and a genuinely deleted appeal must not linger for ever.
 *  - **Cross-app content is untrusted content.** The payload is written by another app, which
 *    is not the same as being written by us, and an image URL that ends up in a `src` is the
 *    obvious way that matters.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Problem, Campaigns, describeProblem, fetchCampaign, isLocalOnly, parseShareLink, problemDetail, safeImage } from './campaigns';
import { config } from './config';
import { Store } from './store';

// ── The pasted link ──────────────────────────────────────────────────────────

const ok = (raw: string) => {
  const r = parseShareLink(raw);
  assert.ok(r.ok, `expected ${raw} to parse: ${r.ok ? '' : r.error}`);
  return r.link;
};

test('a Donations share link becomes a base and a slug', () => {
  // What the "Copy link" button in the Donations admin actually produces: the donor page.
  assert.deepEqual(ok('https://omos.example.org/donations/ramadan'), {
    base: 'https://omos.example.org/donations',
    slug: 'ramadan',
  });
});

test('THE DONATIONS PREFIX IS NEVER ASSUMED to be "/donations"', () => {
  // The admin names the tunnel path, and a masjid that called it "give" would otherwise have
  // every appeal 404 with nothing explaining why.
  assert.deepEqual(ok('https://omos.example.org/give/roof'), { base: 'https://omos.example.org/give', slug: 'roof' });
  assert.deepEqual(ok('https://give.masjid.org/roof'), { base: 'https://give.masjid.org', slug: 'roof' });
  assert.deepEqual(ok('https://omos.example.org/apps/donations/roof'), {
    base: 'https://omos.example.org/apps/donations',
    slug: 'roof',
  });
});

test('a trailing slash, spaces and a query string do not change the appeal', () => {
  assert.deepEqual(ok('  https://omos.example.org/donations/ramadan/  ').slug, 'ramadan');
  assert.deepEqual(ok('https://omos.example.org/donations/ramadan?utm_source=whatsapp').slug, 'ramadan');
  assert.deepEqual(ok('https://omos.example.org/donations/ramadan#give').slug, 'ramadan');
});

test('PLAIN HTTP IS REFUSED ON A PUBLIC HOST, and the message says why', () => {
  // Not pedantry: this app is served over the tunnel as HTTPS, and a browser blocks an http
  // link from it as mixed content. "Invalid link" would send an admin looking for a typo.
  const r = parseShareLink('http://give.masjid.org/ramadan');
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.error, /https/);
  assert.match(r.ok ? '' : r.error, /phones|internet/i);
});

test('a link cut off in the middle of a %-code says so, rather than failing', () => {
  const r = parseShareLink('https://omos.example.org/donations/roof%E2%80');
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.error, /cut off or mistyped/);
});

test('a private address is allowed through, and flagged as inside-the-building only', () => {
  // A masjid testing on their own LAN is doing something reasonable. It just does not work for
  // anybody outside, so it is reported rather than blocked or silently accepted.
  const link = ok('http://192.168.1.20:7881/donations/ramadan');
  assert.equal(link.base, 'http://192.168.1.20:7881/donations');
  assert.equal(isLocalOnly(link), true);
  assert.equal(isLocalOnly(ok('https://omos.example.org/donations/ramadan')), false);
});

test('a link with a sign-in built into it is refused', () => {
  // Forwarding it would send someone's credential to whatever host the link named.
  const r = parseShareLink('https://user:pass@omos.example.org/donations/ramadan');
  assert.equal(r.ok, false);
});

test('the Donations app’s own address is not an appeal', () => {
  const r = parseShareLink('https://omos.example.org/');
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.error, /appeal/i);
});

test('nonsense is refused rather than fetched', () => {
  for (const bad of ['', '   ', 'ramadan', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x']) {
    assert.equal(parseShareLink(bad).ok, false, `${bad} should not parse`);
  }
});

// ── Untrusted content ────────────────────────────────────────────────────────

test('AN IMAGE URL FROM ANOTHER APP IS A URL FROM OUTSIDE', () => {
  const base = 'https://omos.example.org/donations';
  assert.equal(safeImage('javascript:alert(1)', base), '');
  assert.equal(safeImage('data:image/svg+xml,<svg onload=alert(1)>', base), '');
  assert.equal(safeImage('', base), '');
  assert.equal(safeImage(undefined, base), '');
  // A relative path is resolved against DONATIONS, which is where it was written — resolving
  // it against our own origin would point at a file on this server that does not exist. An upload
  // is written from Donations' own root, which is `/donations` out here and not the hostname's.
  assert.equal(safeImage('/uploads/cover.jpg', base), 'https://omos.example.org/donations/uploads/cover.jpg');
  assert.equal(safeImage('//cdn.example.org/c.jpg', base), 'https://cdn.example.org/c.jpg');
  assert.equal(safeImage('uploads/cover.jpg', base), 'https://omos.example.org/donations/uploads/cover.jpg');
  assert.equal(safeImage('https://cdn.example.org/c.jpg', base), 'https://cdn.example.org/c.jpg');
});

// ── A fake Donations ─────────────────────────────────────────────────────────

interface Fake {
  base: string;
  close: () => Promise<void>;
  /** What the next request gets. */
  reply: { status: number; body: string; type?: string };
  hits: number;
  /** Answer the next request with a same-origin 302, the way a trailing-slash rule does. */
  redirectOnce: boolean;
}

async function startDonations(): Promise<Fake> {
  const state: Fake = {
    base: '',
    close: async () => undefined,
    reply: { status: 200, body: '{}' },
    hits: 0,
    redirectOnce: false,
  };
  const server = http.createServer((req, res) => {
    state.hits += 1;
    if (state.redirectOnce) {
      state.redirectOnce = false;
      return res.writeHead(302, { location: `${req.url}?r=1` }).end();
    }
    if (!/^\/api\/public\/campaign\//.test(req.url ?? '')) {
      return res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"no"}');
    }
    res.writeHead(state.reply.status, { 'content-type': state.reply.type ?? 'application/json' });
    res.end(state.reply.body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  state.base = `http://127.0.0.1:${port}`;
  state.close = () => new Promise<void>((r) => server.close(() => r()));
  return state;
}

const campaignJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    data: {
      slug: 'ramadan',
      title: 'Ramadan Appeal',
      type: 'donation',
      description: 'Feeding the neighbourhood every night of Ramadan.',
      coverImage: '/uploads/ramadan.jpg',
      goalAmount: 20000,
      raised: 8450,
      currency: 'gbp',
      allowMonthly: true,
      masjidName: 'Masjid An-Noor',
      ready: true,
      readyReason: '',
      testMode: false,
      // Fields we deliberately do not read. Present so the parser is exercised against the
      // real payload's shape rather than a trimmed one.
      publishableKey: 'pk_test_x',
      presetAmounts: [10, 25, 50],
      thankYou: { heading: 'Jazāk Allāhu khayran' },
      ...over,
    },
  });

test('an appeal comes through, sanitised and in our own shape', async () => {
  const d = await startDonations();
  try {
    d.reply = { status: 200, body: campaignJson() };
    const r = (await fetchCampaign({ base: d.base, slug: 'ramadan' })).load;
    assert.ok(r.ok);
    const c = r.value!;
    assert.equal(c.title, 'Ramadan Appeal');
    assert.equal(c.goalAmount, 20000);
    assert.equal(c.raised, 8450);
    assert.equal(c.currency, 'GBP', 'normalised for Intl, which is case-sensitive about this');
    assert.equal(c.allowMonthly, true);
    assert.equal(c.coverImage, `${d.base}/uploads/ramadan.jpg`);
    assert.equal(c.ready, true);
  } finally {
    await d.close();
  }
});

test('GONE AND COULD-NOT-ASK ARE DIFFERENT ANSWERS', async () => {
  const d = await startDonations();
  try {
    // 404: Donations says this appeal is not there. A settled answer.
    d.reply = { status: 404, body: '{"error":"This donation page isn’t available."}' };
    const gone = (await fetchCampaign({ base: d.base, slug: 'ramadan' })).load;
    assert.deepEqual(gone, { ok: true, value: null }, 'a definite "it is gone"');

    // 503: Donations is restarting. Answering "gone" here would delete a live appeal from a
    // masjid's noticeboard for a whole TTL because of a container restart.
    d.reply = { status: 503, body: 'upstream not ready' };
    assert.equal((await fetchCampaign({ base: d.base, slug: 'ramadan' })).load.ok, false, 'keep what we have');
  } finally {
    await d.close();
  }
});

test('a reply that is not a campaign is kept, not treated as gone', async () => {
  const d = await startDonations();
  try {
    for (const body of ['not json at all', '{"data":null}', '<html>proxy error</html>', '{"data":[]}']) {
      d.reply = { status: 200, body };
      assert.equal((await fetchCampaign({ base: d.base, slug: 'x' })).load.ok, false, `${body.slice(0, 20)} should be KEEP`);
    }
  } finally {
    await d.close();
  }
});

test('a missing field degrades that field, never the whole appeal', async () => {
  // Donations is a separate app on its own release cycle. A renamed or removed field must not
  // empty a masjid's appeals section — it must lose one number.
  const d = await startDonations();
  try {
    d.reply = { status: 200, body: JSON.stringify({ data: { title: 'Roof Fund' } }) };
    const r = (await fetchCampaign({ base: d.base, slug: 'roof' })).load;
    assert.ok(r.ok);
    assert.equal(r.value!.title, 'Roof Fund');
    assert.equal(r.value!.goalAmount, 0, 'no goal is a tile with no progress bar, not an error');
    assert.equal(r.value!.currency, '');
    assert.equal(r.value!.ready, true, 'an older Donations with no `ready` field is working fine');
  } finally {
    await d.close();
  }
});

test('a wrongly typed field is dropped rather than rendered', async () => {
  const d = await startDonations();
  try {
    d.reply = { status: 200, body: campaignJson({ goalAmount: 'lots', title: 42, currency: 'not-a-code' }) };
    const r = (await fetchCampaign({ base: d.base, slug: 'ramadan' })).load;
    assert.ok(r.ok);
    assert.equal(r.value!.goalAmount, 0);
    assert.equal(r.value!.title, 'ramadan', 'falls back to the slug rather than printing "42"');
    assert.equal(r.value!.currency, '');
  } finally {
    await d.close();
  }
});

// ── The list ─────────────────────────────────────────────────────────────────

/** Wait for something that happens by itself. */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(done(), 'it never happened');
}

function tempStore(): { store: Store; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companion-camp-'));
  const store = new Store(path.join(dir, 'data'));
  return {
    store,
    cleanup: () => {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('an appeal that cannot take a donation is hidden from phones and named to the admin', async () => {
  // The tap a musalli gives a tile is the only one they were going to give it, and a QR code on
  // a noticeboard is not the place to discover that an appeal is switched off.
  const d = await startDonations();
  const s = tempStore();
  try {
    d.reply = { status: 200, body: campaignJson({ ready: false, readyReason: 'not-configured' }) };
    const c = new Campaigns(s.store);
    c.set([{ link: { base: d.base, slug: 'ramadan' } }]);

    assert.deepEqual(await c.publicTiles(), [], 'nothing on the phone');
    const admin = (await c.adminView()).items;
    assert.equal(admin.length, 1);
    assert.equal(admin[0].health, 'ok', 'the appeal exists; it just cannot take money');
    assert.match(admin[0].notReady, /^Payments aren’t fully set up/, 'a sentence, never Donations’ code');
  } finally {
    await d.close();
    s.cleanup();
  }
});

test('A TEST-MODE APPEAL IS SHOWN, and the admin is warned', async () => {
  // The masjid chose to feature it and Donations badges it on its own page. But an appeal that
  // takes no real money is something the admin should hear from us, not from a puzzled donor.
  const d = await startDonations();
  const s = tempStore();
  try {
    d.reply = { status: 200, body: campaignJson({ testMode: true }) };
    const c = new Campaigns(s.store);
    c.set([{ link: { base: d.base, slug: 'ramadan' } }]);
    assert.equal((await c.publicTiles()).length, 1);
    assert.equal((await c.adminView()).items[0].testMode, true);
  } finally {
    await d.close();
    s.cleanup();
  }
});

test('the order the admin typed is the order on the phone', async () => {
  const d = await startDonations();
  const s = tempStore();
  try {
    d.reply = { status: 200, body: campaignJson() };
    const c = new Campaigns(s.store);
    c.set([
      { link: { base: d.base, slug: 'roof' } },
      { link: { base: d.base, slug: 'ramadan' } },
    ]);
    assert.deepEqual((await c.publicTiles()).map((t) => t.href), [`${d.base}/roof`, `${d.base}/ramadan`]);
  } finally {
    await d.close();
    s.cleanup();
  }
});

test('FIFTY PHONES AT MAGHRIB COST ONE REQUEST PER APPEAL', async () => {
  // On a Pi running the core, Display and Donations on one box, the stampede is the outage.
  const d = await startDonations();
  const s = tempStore();
  try {
    d.reply = { status: 200, body: campaignJson() };
    const c = new Campaigns(s.store);
    c.set([{ link: { base: d.base, slug: 'ramadan' } }]);
    d.hits = 0;
    await Promise.all(Array.from({ length: 50 }, () => c.publicTiles()));
    assert.equal(d.hits, 1, 'in-flight dedupe, then the TTL');
  } finally {
    await d.close();
    s.cleanup();
  }
});

test('the list survives a restart, and an entry that stopped being valid is dropped', async () => {
  const s = tempStore();
  try {
    const link = { base: 'https://omos.example.org/donations', slug: 'ramadan' };
    new Campaigns(s.store).set([{ link }, { id: 'cmp_1' }]);
    assert.deepEqual(new Campaigns(s.store).list(), [{ link }, { id: 'cmp_1' }], 'read back from the volume');

    // Something wrote nonsense into the store. It is skipped rather than crashing the server on
    // boot, which is the failure mode that matters for a value read at construction time.
    s.store.setJson('campaigns.chosen', ['x', { link: 'not-a-link' }, { id: 4 }, { id: '' }, null, { id: 'cmp_2' }]);
    assert.deepEqual(new Campaigns(s.store).list(), [{ id: 'cmp_2' }]);
    s.store.del('campaigns.chosen');
    s.store.setJson('campaigns.links', ['https://omos.example.org/donations/ok', 'not-a-link', 42, null]);
    assert.deepEqual(new Campaigns(s.store).list(), [{ link: { ...link, slug: 'ok' } }]);
  } finally {
    s.cleanup();
  }
});

test('removing an appeal forgets what was cached about it', async () => {
  // Otherwise removing and re-adding a link shows whatever was last seen rather than re-checking
  // — which is exactly what an admin does after fixing something in Donations.
  const d = await startDonations();
  const s = tempStore();
  try {
    d.reply = { status: 200, body: campaignJson() };
    const c = new Campaigns(s.store);
    c.set([{ link: { base: d.base, slug: 'ramadan' } }]);
    await c.publicTiles();
    c.set([]);
    c.set([{ link: { base: d.base, slug: 'ramadan' } }]);
    d.hits = 0;
    await c.publicTiles();
    assert.equal(d.hits, 1, 're-checked rather than served from the old entry');
  } finally {
    await d.close();
    s.cleanup();
  }
});

// ── Why it did not work ──────────────────────────────────────────────────────
//
// The first version answered "we couldn't reach this appeal" to every one of these, which is
// the one explanation an admin has already ruled out by opening the link in their own browser.
// Whatever is uncertain about another app's availability, WHICH WAY it failed is knowable.

test('AN HTTP ERROR IS REPORTED AS ONE, with its status', async () => {
  const d = await startDonations();
  try {
    d.reply = { status: 403, body: 'forbidden' };
    const r = await fetchCampaign({ base: d.base, slug: 'ramadan' });
    assert.equal(r.load.ok, false);
    assert.deepEqual(r.problem, { kind: 'http', status: 403 });
    // A 403 in front of a PUBLIC donor page is nearly always an access rule, so the sentence
    // says so rather than blaming the link.
    assert.match(describeProblem(r.problem!), /refused|login/i);
    assert.equal(problemDetail(r.problem!), 'HTTP 403');
  } finally {
    await d.close();
  }
});

test('a name that does not resolve says so, and names the host', async () => {
  // The commonest real cause: the admin's phone looks the address up on the internet and the
  // link works; the server behind them cannot, and gets told nothing useful.
  const r = await fetchCampaign({ base: 'https://not-a-real-host.invalid/donations', slug: 'ramadan' });
  assert.equal(r.load.ok, false);
  assert.equal(r.problem?.kind, 'dns');
  assert.match(describeProblem(r.problem!), /not-a-real-host\.invalid/);
  assert.match(describeProblem(r.problem!), /look up/i);
});

test('nothing listening is not the same as a name that will not resolve', async () => {
  // Port 1 on loopback: resolves instantly, refuses instantly.
  const r = await fetchCampaign({ base: 'http://127.0.0.1:1/donations', slug: 'ramadan' });
  assert.equal(r.load.ok, false);
  assert.equal(r.problem?.kind, 'refused');
});

test('a reply that is not a campaign is reported as such, not as unreachable', async () => {
  const d = await startDonations();
  try {
    d.reply = { status: 200, body: '<html>an error page from something in front</html>', type: 'text/html' };
    const r = await fetchCampaign({ base: d.base, slug: 'ramadan' });
    assert.equal(r.problem?.kind, 'body');
    assert.match(describeProblem(r.problem!), /wasn’t an appeal|Share/);
  } finally {
    await d.close();
  }
});

test('every problem has a sentence and a technical line, and neither is empty', () => {
  // A missing branch here would surface as a blank warning box on the panel — the failure mode
  // this whole taxonomy exists to prevent, reintroduced by a switch that fell through.
  const all: Problem[] = [
    { kind: 'dns', host: 'h' },
    { kind: 'refused', host: 'h' },
    { kind: 'tls', host: 'h' },
    { kind: 'timeout', host: 'h' },
    { kind: 'redirect', to: 'https://x' },
    { kind: 'http', status: 500 },
    { kind: 'body' },
  ];
  for (const p of all) {
    assert.ok(describeProblem(p).length > 20, `${p.kind} needs a real sentence`);
    assert.ok(problemDetail(p).length > 3, `${p.kind} needs a detail line`);
  }
});

// ── Redirects ────────────────────────────────────────────────────────────────

/** A server that redirects once, to wherever it is told. */
async function startRedirector(to: string): Promise<{ base: string; close: () => Promise<void> }> {
  const server = http.createServer((_req, res) => {
    res.writeHead(302, { location: to }).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}/donations`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('A SAME-ORIGIN REDIRECT IS FOLLOWED, because this call carries no credential', async () => {
  // Everything else in this app sets redirect:'error' — and the REASON is that those calls
  // present X-OpenMasjid-App-Secret. This one is an anonymous GET to a public page, so refusing
  // a trailing-slash or canonical-host redirect buys no secrecy and breaks real deployments.
  const d = await startDonations();
  try {
    d.redirectOnce = true;
    d.reply = { status: 200, body: campaignJson() };
    const r = await fetchCampaign({ base: d.base, slug: 'ramadan' });
    assert.equal(r.load.ok, true, 'the redirect was followed');
    assert.equal(r.load.ok && r.load.value?.title, 'Ramadan Appeal');
  } finally {
    await d.close();
  }
});

test('A CROSS-ORIGIN HOP TO A PRIVATE ADDRESS IS REFUSED, even from a private start', async () => {
  // The address the admin typed may be a LAN one. A redirect TARGET may not be, unless it is
  // the same origin we were already talking to — otherwise a pasted link becomes a way to make
  // this server fetch arbitrary addresses on the masjid's own network.
  const d = await startDonations();
  const rd = await startRedirector(`${d.base}/api/public/campaign/ramadan`);
  try {
    const r = await fetchCampaign({ base: rd.base, slug: 'ramadan' });
    assert.equal(r.load.ok, false);
    assert.equal(r.problem?.kind, 'redirect');
  } finally {
    await rd.close();
    await d.close();
  }
});

test('A REDIRECT MAY NOT REACH A PRIVATE ADDRESS, however the first link looked', async () => {
  // Only the address the admin typed may be a LAN one. Without this, a public link that
  // redirects turns the admin's paste box into a port scanner for the masjid's own network.
  const rd = await startRedirector('http://192.168.1.1/admin');
  try {
    const r = await fetchCampaign({ base: rd.base, slug: 'ramadan' });
    assert.equal(r.load.ok, false);
    assert.equal(r.problem?.kind, 'redirect');
    assert.match(describeProblem(r.problem!), /redirected/i);
  } finally {
    await rd.close();
  }
});

test('a redirect loop gives up rather than spinning', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(302, { location: `https://example.invalid${req.url}` }).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  try {
    const r = await fetchCampaign({ base: `http://127.0.0.1:${port}/donations`, slug: 'ramadan' });
    assert.equal(r.load.ok, false);
    // Either it ran out of hops or the invalid host failed to resolve — both are refusals, and
    // neither is a hang.
    assert.ok(r.problem?.kind === 'redirect' || r.problem?.kind === 'dns');
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('the panel is told which way it failed, not just that it did', async () => {
  const s = tempStore();
  try {
    const c = new Campaigns(s.store);
    c.set([{ link: { base: 'https://not-a-real-host.invalid/donations', slug: 'ramadan' } }]);
    const row = (await c.adminView()).items[0];
    assert.equal(row.health, 'unreachable');
    assert.match(row.why, /look up/i, 'a sentence a volunteer can act on');
    assert.match(row.detail, /DNS lookup failed/, 'and the technical line under it');
    assert.deepEqual(await c.publicTiles(), [], 'and nothing on a phone either way');
  } finally {
    s.cleanup();
  }
});

// ── The Donations on this box, over the real broker client ───────────────────
//
// A fake PLATFORM on a real socket, so `brokerCall`, the size caps, the schemas and the failure
// mapping all run. `config` is read once at boot, so a test sets the two values it needs.

const OWN = 'https://arrahmahserver.org/donations';

const appeal = (slug: string, over: Record<string, unknown> = {}) => ({
  id: `cmp_${slug}`,
  slug,
  title: `The ${slug} appeal`,
  type: 'donation',
  active: true,
  description: 'Plain text.',
  image: `${OWN}/uploads/${slug}.jpg`,
  url: `${OWN}/${slug}`,
  goalAmount: 20000,
  raised: 8450,
  allowMonthly: true,
  ready: true,
  readyReason: '',
  testMode: false,
  ...over,
});

const listing = (appeals: unknown[], over: Record<string, unknown> = {}) => ({
  v: 1,
  online: true,
  publicBaseUrl: OWN,
  currency: 'USD',
  truncated: false,
  appeals,
  ...over,
});

interface Box {
  store: Store;
  reply: { status: number; body: unknown };
  calls: { url: string; secret: unknown; body: string }[];
  /** A fresh process over the same volume. */
  boot: () => Campaigns;
}

async function withBox(run: (box: Box) => Promise<void>): Promise<void> {
  const s = tempStore();
  const box: Box = { store: s.store, reply: { status: 200, body: listing([]) }, calls: [], boot: () => new Campaigns(s.store) };
  const platform = http.createServer((req, res) => {
    const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.url === '/api/auth/session') return json(200, { authenticated: /omos_session=/.test(req.headers.cookie ?? ''), username: 'Hasan' });
    if (!req.url?.startsWith('/api/fabric/app/')) return json(404, {});
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      box.calls.push({ url: `${req.method} ${req.url}`, secret: req.headers['x-openmasjid-app-secret'], body });
      json(box.reply.status, box.reply.body);
    });
  });
  await new Promise<void>((r) => platform.listen(0, '127.0.0.1', r));
  const saved = { ...config };
  config.omosBaseUrl = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  config.omosAppSecret = 'our-secret';
  try {
    await run(box);
  } finally {
    Object.assign(config, saved);
    await new Promise<void>((r) => platform.close(() => r()));
    s.cleanup();
  }
}

const down = (code: string, status = 503) => ({ status, body: { fabric_error: { code, message: 'x' } } });
const hrefs = async (c: Campaigns) => (await c.publicTiles()).map((t) => t.href);
const pasted = (...slugs: string[]) => slugs.map((s) => `${OWN}/${s}`);

test('the call is donations/appeals/list, with our secret and nothing in use', () =>
  withBox(async (box) => {
    const view = await box.boot().adminView();
    assert.deepEqual(box.calls, [{ url: 'POST /api/fabric/app/donations/appeals/list', secret: 'our-secret', body: '{"using":[]}' }]);
    assert.deepEqual(view, { source: { code: '', message: '' }, items: [], available: [], truncated: false, max: 12 });
  }));

test('NOTHING IS SHOWN UNTIL SOMEBODY TURNS IT ON, and then in their order, tuition included', () =>
  withBox(async (box) => {
    box.reply.body = listing([appeal('ramadan'), appeal('roof'), appeal('tuition', { type: 'tuition' })]);
    const c = box.boot();
    assert.deepEqual(await c.publicTiles(), []);
    assert.deepEqual((await c.adminView()).available.map((a) => a.id), ['cmp_ramadan', 'cmp_roof', 'cmp_tuition']);

    c.set([{ id: 'cmp_tuition' }, { id: 'cmp_ramadan' }]);
    assert.deepEqual(await hrefs(c), pasted('tuition', 'ramadan'));
    const view = await c.adminView();
    assert.deepEqual(view.items.map((a) => [a.id, a.canShow]), [['cmp_tuition', true], ['cmp_ramadan', true]]);
    assert.deepEqual(view.available.map((a) => a.id), ['cmp_roof'], 'a new appeal waits to be chosen');

    // And it is all still there after a restart.
    assert.deepEqual(await hrefs(box.boot()), pasted('tuition', 'ramadan'));
  }));

test('a tile carries everything the phone draws', () =>
  withBox(async (box) => {
    box.reply.body = listing([appeal('ramadan')]);
    const c = box.boot();
    c.set([{ id: 'cmp_ramadan' }]);
    assert.deepEqual(await c.publicTiles(), [
      {
        slug: 'ramadan',
        title: 'The ramadan appeal',
        description: 'Plain text.',
        coverImage: `${OWN}/uploads/ramadan.jpg`,
        goalAmount: 20000,
        raised: 8450,
        currency: 'USD',
        allowMonthly: true,
        href: `${OWN}/ramadan`,
      },
    ]);
    box.reply.body = listing([appeal('ramadan', { image: 'javascript:alert(1)' })]);
    await c.refresh();
    assert.equal((await c.publicTiles())[0].coverImage, '');
  }));

test('AN APPEAL HIDDEN IN DONATIONS NEVER REACHES A PHONE', () =>
  withBox(async (box) => {
    // Exactly the five fields Donations sends for one.
    const hidden = { id: 'cmp_staff', slug: 'staff', title: 'Staff', type: 'donation', active: false };
    box.reply.body = listing([hidden, { ...appeal('odd'), active: 'yes' }]);
    const c = box.boot();
    c.set([{ id: 'cmp_staff' }, { id: 'cmp_odd' }]);
    assert.deepEqual(await c.publicTiles(), [], 'and an unreadable switch counts as off');
    const view = await c.adminView();
    assert.deepEqual(view.items.map((a) => [a.title, a.health]), [['Staff', 'off'], ['The odd appeal', 'off']]);
    c.set([]);
    assert.deepEqual((await c.adminView()).available, [], 'nor is it offered');
  }));

test('SAVED LINKS BECOME APPEALS BY THEMSELVES, in order, and the old list is left alone', () =>
  withBox(async (box) => {
    const old = [...pasted('support-ar-rahmah-institute'), 'https://give.other.invalid/roof', ...pasted('tuition')];
    box.store.setJson('campaigns.links', old);
    box.reply.body = listing([appeal('tuition', { type: 'tuition' }), appeal('support-ar-rahmah-institute')]);
    const c = box.boot();
    assert.deepEqual(await hrefs(c), pasted('support-ar-rahmah-institute', 'tuition'));

    const moved = [{ id: 'cmp_support-ar-rahmah-institute' }, { link: 'https://give.other.invalid/roof' }, { id: 'cmp_tuition' }];
    assert.deepEqual(box.store.getJson('campaigns.chosen', null), moved);
    assert.deepEqual(box.store.getJson('campaigns.links', null), old, 'an older version still finds its list');

    await c.refresh();
    assert.deepEqual(box.store.getJson('campaigns.chosen', null), moved, 'a second pass changes nothing');
  }));

test('a link converts only on an exact match, and a hidden appeal still matches', () =>
  withBox(async (box) => {
    const other = ['https://arrahmahserver.org/give/roof', 'https://other.invalid/donations/roof', ...pasted('deleted')];
    box.store.setJson('campaigns.links', [...other, ...pasted('eid')]);
    box.reply.body = listing([appeal('roof'), { id: 'cmp_eid', slug: 'eid', title: 'Eid', type: 'donation', active: false }], {
      publicBaseUrl: `${OWN}/`, // a trailing slash is the same address
    });
    const c = box.boot();
    c.set(c.list()); // before any list has arrived: nothing to convert on
    assert.ok(c.list().every((x) => 'link' in x));
    // The list alone, without waiting on three links that go nowhere.
    void c.publicTiles();
    await until(() => c.list().some((x) => 'id' in x));
    assert.deepEqual(box.store.getJson('campaigns.chosen', null), [...other.map((link) => ({ link })), { id: 'cmp_eid' }]);
  }));

test('NOTHING CONVERTS while Donations is failing, offline, or without a real address', () =>
  withBox(async (box) => {
    box.store.setJson('campaigns.links', ['https://own.invalid/donations/roof']);
    const base = { publicBaseUrl: 'https://own.invalid/donations' };
    for (const reply of [
      down('target_unreachable'),
      down('not_granted', 403),
      { status: 200, body: listing([appeal('roof')], { ...base, online: false }) },
      { status: 200, body: listing([appeal('roof')], { publicBaseUrl: 'http://own.invalid/donations' }) },
      { status: 200, body: listing([appeal('roof')], { publicBaseUrl: '' }) },
      { status: 200, body: { nonsense: true } },
    ]) {
      box.reply = reply;
      const c = box.boot();
      await c.adminView();
      assert.deepEqual(c.list(), [{ link: { base: 'https://own.invalid/donations', slug: 'roof' } }]);
    }
    assert.equal(box.store.getJson('campaigns.chosen', null), null);
  }));

test('a link to an appeal already chosen does not put it in twice', () =>
  withBox(async (box) => {
    box.reply.body = listing([appeal('roof'), appeal('eid')]);
    const c = box.boot();
    await c.adminView();
    // Pasting a link to this box's own Donations is choosing the appeal.
    c.set([{ id: 'cmp_eid' }, { id: 'cmp_roof' }, { link: { base: OWN, slug: 'eid' } }]);
    assert.deepEqual(c.list(), [{ id: 'cmp_eid' }, { id: 'cmp_roof' }]);
  }));

test('A RENAMED APPEAL OR A NEW DOMAIN FIXES ITSELF', () =>
  withBox(async (box) => {
    box.reply.body = listing([appeal('roof')]);
    const c = box.boot();
    c.set([{ id: 'cmp_roof' }]);
    assert.deepEqual(await hrefs(c), pasted('roof'));
    box.reply.body = listing([appeal('roof', { slug: 'new-roof', url: 'https://new.example.org/give/new-roof' })], {
      publicBaseUrl: 'https://new.example.org/give',
    });
    await c.refresh();
    assert.deepEqual(await hrefs(c), ['https://new.example.org/give/new-roof']);
  }));

test('NOT SHARED ONLINE: the choice is kept, phones get nothing, and the admin is told', () =>
  withBox(async (box) => {
    const c = box.boot();
    c.set([{ id: 'cmp_roof' }]);
    for (const [row, over] of [
      [{ url: '', image: '' }, { online: false, publicBaseUrl: '' }],
      [{}, { online: false }],
      [{ url: 'http://192.168.1.4:7860/roof' }, { publicBaseUrl: 'http://192.168.1.4:7860' }],
    ] as const) {
      box.reply.body = listing([appeal('roof', row)], over);
      await c.refresh();
      assert.deepEqual(await c.publicTiles(), []);
      const view = await c.adminView();
      assert.equal(view.source.code, 'not_shared');
      assert.match(view.source.message, /^Donations isn’t shared over the internet yet.*Your choices are saved and will appear by themselves\.$/);
      assert.deepEqual([view.items[0].canShow, view.items[0].health], [false, 'ok']);
    }
    // One odd address among good ones hides only itself.
    box.reply.body = listing([appeal('roof', { url: 'http://arrahmahserver.org/donations/roof' })]);
    await c.refresh();
    assert.deepEqual(await c.publicTiles(), []);

    box.reply.body = listing([appeal('roof')]);
    await c.refresh();
    assert.deepEqual(await hrefs(c), pasted('roof'), 'and it appears by itself');
  }));

test('AN OUTAGE KEEPS THE LAST TILES; a deleted appeal goes, and is named', () =>
  withBox(async (box) => {
    box.reply.body = listing([appeal('roof'), appeal('eid')]);
    const c = box.boot();
    c.set([{ id: 'cmp_roof' }, { id: 'cmp_eid' }]);
    await c.publicTiles();
    for (const reply of [down('target_unreachable'), down('timeout', 504), { status: 500, body: {} }, { status: 200, body: 'junk' }]) {
      box.reply = reply;
      await c.refresh();
      assert.equal((await c.publicTiles()).length, 2);
      assert.match((await c.adminView()).source.message, /phones keep showing the last appeals it sent/);
    }

    box.reply = { status: 200, body: listing([appeal('eid')]) };
    await c.refresh();
    assert.deepEqual(await hrefs(c), pasted('eid'));
    assert.deepEqual((await c.adminView()).items.map((a) => a.health), ['gone', 'ok']);

    // Uninstalling Donations is an answer, not an outage: its pages are gone too.
    box.reply = down('not_granted', 403);
    await c.refresh();
    assert.deepEqual(await c.publicTiles(), []);
    assert.equal(c.list().length, 2, 'and the choices wait for it to come back');
  }));

test('AN APPEAL MISSING FROM A CUT-SHORT LIST HAS NOT BEEN DELETED', () =>
  withBox(async (box) => {
    const c = box.boot();
    c.set([{ id: 'cmp_roof' }]);
    // Either Donations says it stopped early, or it sent a row we could not read.
    for (const body of [listing([appeal('eid')], { truncated: true }), listing([appeal('eid'), { slug: 'roof' }])]) {
      box.reply.body = body;
      await c.refresh();
      const view = await c.adminView();
      assert.equal(view.items[0].health, 'unreachable');
      assert.match(view.items[0].why, /didn’t include this appeal.*choice is saved/);
      assert.equal(view.truncated, true);
      assert.deepEqual(view.available.map((a) => a.id), ['cmp_eid'], 'one bad row costs only itself');
    }
  }));

test('FIFTY PHONES COST ONE BROKER CALL, and a masjid with no appeals costs none', () =>
  withBox(async (box) => {
    box.reply.body = listing([appeal('roof'), appeal('eid')]);
    const c = box.boot();
    await c.publicTiles();
    assert.equal(box.calls.length, 0);
    c.set([{ id: 'cmp_roof' }, { id: 'cmp_eid' }]);
    await Promise.all(Array.from({ length: 50 }, () => c.publicTiles()));
    await c.publicTiles();
    assert.equal(box.calls.length, 1);

    // And no faster while it is down.
    box.reply = down('target_unreachable');
    await c.refresh();
    for (let i = 0; i < 5; i++) await c.publicTiles();
    assert.equal(box.calls.length, 2);
  }));

test('DONATIONS IS TOLD WHICH OF ITS APPEALS WE SHOW, and when we stop', () =>
  withBox(async (box) => {
    box.reply.body = listing([appeal('roof'), appeal('eid')]);
    const last = () => JSON.parse(box.calls.at(-1)!.body);
    const c = box.boot();
    c.set([{ id: 'cmp_eid' }, { id: 'cmp_roof' }]);
    await c.adminView();
    assert.deepEqual(last(), { using: ['cmp_eid', 'cmp_roof'] });

    // A new order is not news. A change is, without waiting for the next poll.
    c.set([{ id: 'cmp_roof' }, { id: 'cmp_eid' }]);
    await c.adminView();
    assert.equal(box.calls.length, 1);
    c.set([{ id: 'cmp_roof' }]);
    await c.adminView();
    assert.deepEqual(last(), { using: ['cmp_roof'] });

    // A pasted link to another site is not one of theirs.
    const elsewhere = parseShareLink('https://127.0.0.1:1/roof');
    assert.ok(elsewhere.ok);
    c.set([{ id: 'cmp_roof' }, { link: elsewhere.link }]);
    await c.refresh();
    assert.deepEqual(last(), { using: ['cmp_roof'] });

    // The last one goes while a list is still on its way: the phones that open next pass it on.
    const slow = c.refresh();
    c.set([]);
    await slow;
    assert.deepEqual(last(), { using: ['cmp_roof'] });
    const realNow = Date.now;
    Date.now = () => realNow() + 61_000;
    try {
      const calls = box.calls.length;
      assert.deepEqual(await c.publicTiles(), []);
      await until(() => box.calls.length > calls);
      assert.deepEqual(last(), { using: [] });
      await c.refresh(); // settles the one in flight
      const told = box.calls.length;
      await c.publicTiles();
      assert.equal(box.calls.length, told, 'and then nobody asks again');
    } finally {
      Date.now = realNow;
    }
  }));

test('EVERY BROKER FAILURE HAS ITS OWN SENTENCE, and none is about prayer times', () =>
  withBox(async (box) => {
    const said = new Map<string, string>();
    for (const [status, body] of [
      ...['not_granted', 'target_not_installed', 'target_unreachable', 'timeout', 'rate_limited', 'unauthorized', 'response_too_large'].map(
        (code) => [503, { fabric_error: { code } }] as const,
      ),
      ...['bad_request', 'forbidden', 'too_many_requests', 'not_ready'].map((error) => [400, { error }] as const),
      [500, {}],
      [418, {}],
      [200, { v: 2, appeals: [] }],
    ] as const) {
      box.reply = { status, body };
      const { source } = await box.boot().adminView();
      assert.ok(source.code);
      said.set(source.code, source.message);
    }
    config.omosBaseUrl = 'http://127.0.0.1:1';
    said.set('unreachable', (await box.boot().adminView()).source.message);
    config.omosBaseUrl = '';
    said.set('not_embedded', (await box.boot().adminView()).source.message);

    assert.equal(said.size, 16);
    for (const [code, message] of said) {
      assert.match(message, /\.$/, code);
      assert.doesNotMatch(message, /display|prayer|timetable|undefined/i, code);
      assert.ok(!message.includes('_'), `${code} is not shown raw`);
    }
    assert.match(said.get('not_granted')!, /install OpenMasjid Donations.*or update it/);
    assert.match(said.get('target_unreachable')!, /isn’t running/);
    assert.match(said.get('bad_payload')!, /Updating both apps/);
  }));

test('EVERY “NOT READY” CODE IS A SENTENCE, never the code', () =>
  withBox(async (box) => {
    const c = box.boot();
    c.set([{ id: 'cmp_roof' }]);
    const said = new Set<string>();
    for (const readyReason of ['no-account', 'not-configured', 'unreachable', 'something-new', '']) {
      box.reply.body = listing([appeal('roof', { ready: false, readyReason })]);
      await c.refresh();
      assert.deepEqual(await c.publicTiles(), []);
      const [item] = (await c.adminView()).items;
      assert.match(item.notReady, /^[A-Z].*\.$/);
      assert.doesNotMatch(item.notReady, /no-account|not-configured|something-new/);
      said.add(item.notReady);
    }
    assert.equal(said.size, 4);
  }));

test('a test-mode appeal on this box shows, and is flagged', () =>
  withBox(async (box) => {
    box.reply.body = listing([appeal('roof', { testMode: true })]);
    const c = box.boot();
    c.set([{ id: 'cmp_roof' }]);
    assert.equal((await c.publicTiles()).length, 1);
    assert.equal((await c.adminView()).items[0].testMode, true);
  }));

// ── The routes ───────────────────────────────────────────────────────────────

test('the admin routes: signed in only, saved whole or not at all, twelve at most', () =>
  withBox(async (box) => {
    const all = Array.from({ length: 13 }, (_, i) => appeal(`a${i}`));
    box.reply.body = listing(all);
    const { buildServer } = await import('./server');
    const app = await buildServer({ store: box.store, publicDir: path.join(os.tmpdir(), 'nope') });
    try {
      for (const [method, url] of [['GET', ''], ['POST', ''], ['POST', '/refresh']] as const) {
        assert.equal((await app.inject({ method, url: `/api/admin/campaigns${url}` })).statusCode, 401);
      }
      assert.equal(box.calls.length, 0, 'and a stranger cannot make us call anybody');

      const signIn = await app.inject({ method: 'GET', url: '/api/session', headers: { cookie: 'omos_session=t' } });
      const cookie = String(signIn.headers['set-cookie']).split(';')[0];
      const post = (payload: object) => app.inject({ method: 'POST', url: '/api/admin/campaigns', headers: { cookie }, payload });
      const phone = async () => (await app.inject({ method: 'GET', url: '/api/public/campaigns' })).json<{ data: { tiles: { slug: string }[] } }>().data.tiles.map((t) => t.slug);

      const ok = await post({ items: [{ id: 'cmp_a3' }, { id: 'cmp_a1' }] });
      assert.equal(ok.statusCode, 200);
      assert.deepEqual(ok.json<{ data: { items: { id: string }[] } }>().data.items.map((x) => x.id), ['cmp_a3', 'cmp_a1']);
      assert.deepEqual(await phone(), ['a3', 'a1']);

      const refused: [object, RegExp][] = [
        [{ items: all.map((a) => ({ id: a.id })) }, /up to 12/],
        [{ items: [{ id: 'cmp_a1' }, { id: 'cmp_a1' }] }, /already/],
        [{ items: [{ id: 'cmp_a1' }, { link: 'http://give.example.org/roof' }] }, /https.*give\.example\.org/],
        [{ items: [{ id: '' }] }, /could not be read/],
        [{ items: [{ id: 'x', link: 'https://y.org/z' }] }, /could not be read/],
        [{ links: ['https://y.org/z'] }, /could not be read/],
      ];
      for (const [payload, error] of refused) {
        const r = await post(payload);
        assert.equal(r.statusCode, 400, JSON.stringify(payload).slice(0, 60));
        assert.match(r.json<{ error: string }>().error, error);
      }
      assert.deepEqual(await phone(), ['a3', 'a1'], 'a refused list changes nothing');

      const before = box.calls.length;
      assert.equal((await app.inject({ method: 'POST', url: '/api/admin/campaigns/refresh', headers: { cookie } })).statusCode, 200);
      assert.equal(box.calls.length, before + 1, '“Check again” asks again');
    } finally {
      await app.close();
    }
  }));
