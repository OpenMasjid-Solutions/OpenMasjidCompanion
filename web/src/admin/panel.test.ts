// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * What the admin panel says, drawn to HTML with no browser.
 *
 * Effects do not run here, so each card shows its first state. That is enough for the thing worth
 * pinning: a volunteer is never told something is coming, spinning or done when it is not.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as { window?: unknown }).window = { __OMOS_BASE__: '', location: { origin: 'https://x', hostname: '192.168.1.31', pathname: '/admin', search: '' } };
const { Panel, SignedOut } = await import('./Admin');
const { Rail, movedTo, sectionOf } = await import('./Shell');
const { ContactFields, changesIn, hasLinks } = await import('./ContactForm');
const { DISPLAY, DONATIONS, focusFor, openIn, signInPath } = await import('./jump');
const { Toggle } = await import('./Card');
const { SaveBar } = await import('./SaveBar');
const { Figures } = await import('./Insights');
const { AppealsCard, arrange, moved, refOf } = await import('./Appeals');

type Status = NonNullable<Parameters<typeof Panel>[0]['status']>;

function status(over: { id?: string; enabled?: boolean; configured?: boolean; calcFromDisplay?: boolean } = {}): Status {
  const { id = 'main', enabled = true, configured = true, calcFromDisplay = true } = over;
  return {
    remote: {
      configured,
      enabled,
      publicUrl: enabled ? 'https://omos.example.org/companion' : '',
      domain: 'example.org',
      basePath: '/companion',
      reachable: true,
      checkedAt: 1,
    },
    timetable: { id, name: id, masjidName: '', timezone: 'Europe/London', days: 30, at: 1, stale: false, problem: null, marks: { maghrib: false }, calcFromDisplay },
    pwa: { appName: '', effectiveName: 'Masjid', icon: { source: 'bundled', at: 0, hasUpload: false } },
  };
}

const draw = (s: Status | null, statusError = '', section: Parameters<typeof Panel>[0]['section'] = 'overview') =>
  renderToStaticMarkup(createElement(Panel, { section, status: s, statusError, loadStatus: async () => undefined }));

/** The titles of the cards somebody can see with this section open. */
const cards = (s: Status, section: Parameters<typeof Panel>[0]['section']): string[] => {
  const open = draw(s, '', section).split('<div class="stack"').find((pane) => pane.startsWith('>')) ?? '';
  return [...open.matchAll(/<h2 class="section-title">([^<]*)</g)].map((m) => m[1].replace('&amp;', '&'));
};

test('A TIMETABLE NOBODY HAS CHOSEN IS MARKED AS NEEDED', () => {
  assert.match(draw(status({ id: '' })), />Needed</);
  assert.doesNotMatch(draw(status()), />Needed</);
});

test('nothing on the panel claims to be unfinished', () => {
  for (const html of [draw(status()), draw(status({ configured: false, enabled: false })), draw(null)]) {
    assert.doesNotMatch(html, /coming soon|early build|tap the bell/i);
  }
});

test('the heading stops asking for setup once setup is done', () => {
  assert.match(draw(status()), />Your masjid’s app</);
  assert.match(draw(status()), /Everything is set up/);
  // Never while a card is asking for something, or before anything has been checked.
  const broken = status();
  broken.timetable.problem = { code: 'x', message: 'Display is not answering.', retryable: true };
  for (const html of [draw(broken), draw(null), draw(status({ id: '' })), draw(status({ enabled: false }))]) {
    assert.doesNotMatch(html, /Everything is set up/);
  }
  assert.match(draw(status({ id: '' })), />Set up your app</);
  assert.match(draw(status({ enabled: false })), />Set up your app</);
});

test('A STATUS THAT CANNOT BE READ SAYS SO, WITH A WAY TO TRY AGAIN', () => {
  const html = draw(null, 'No connection to the masjid right now.');
  assert.match(html, /No connection to the masjid right now\./);
  assert.match(html, /Try again/);
  // …and does not claim the app is not under OpenMasjidOS, which it does not know.
  assert.doesNotMatch(html, /running under OpenMasjidOS/);
  assert.doesNotMatch(html, /Set up your app/);
});

test('the visit figures come after the poster they are about', () => {
  assert.deepEqual(cards(status(), 'share'), ['Poster and QR code', 'App name and icon', 'Who’s using it']);
});

test('THE FIGURES ARE VISITS, NOT PHONES', () => {
  const html = renderToStaticMarkup(
    createElement(Figures, {
      data: {
        devices: [{ key: 'ios', count: 7 }],
        browsers: [{ key: 'safari', count: 7 }],
        modes: [{ key: 'standalone', count: 7 }],
        total: 7,
        days: 7,
        windowDays: 30,
        perDay: [],
      },
    }),
  );
  assert.match(html, /daily visits in the last 30 days/);
  assert.doesNotMatch(html, /phones? opened/);
});

test('A SIGN-IN THAT RAN OUT COMES WITH A BUTTON', () => {
  const html = renderToStaticMarkup(createElement(SignedOut, { onSignIn: () => undefined, busy: false, error: '' }));
  assert.match(html, /role="alert"/);
  assert.match(html, /<button[^>]*>Sign in again</);
});

test('REMOTE ACCESS IS THE FIRST STEP UNTIL IT IS ON, THEN MOVES TO ADVANCED', () => {
  const off = status({ enabled: false });
  assert.equal(cards(off, 'overview')[0], 'Turn on Remote access');
  assert.ok(!cards(off, 'advanced').includes('Turn on Remote access'));
  assert.deepEqual(cards(status(), 'overview'), ['Daily visits', 'Today’s prayer times', 'Quick actions', 'Recent announcements', 'Appeals showing']);
  assert.deepEqual(cards(status(), 'times'), ['Prayer timetable']);
  assert.deepEqual(cards(status(), 'contact'), ['Contact details']);
  // Standalone has no timetable to choose from, so that page says why instead of being empty.
  assert.deepEqual(cards(status({ configured: false, enabled: false }), 'times'), ['Running on its own']);
  assert.deepEqual(cards(status(), 'advanced'), ['Shared over the internet', 'Month view', 'Test alert']);
  // The method is only ours to ask for when Display is too old to say it.
  assert.ok(cards(status({ calcFromDisplay: false }), 'advanced').includes('Near me times'));
});

test('one section is open and marked, and the rest are kept on the page but hidden', () => {
  const html = draw(status(), '', 'share');
  assert.equal(html.match(/aria-current="page"/g)?.length, 1);
  assert.match(html, /<a href="\/admin\/share" aria-current="page"/);
  assert.equal(html.match(/<div class="stack" hidden="">/g)?.length, 7);
  assert.doesNotMatch(draw(status(), '', 'times'), /st-nav/, 'only Settings has a list of its own');
  const rail = renderToStaticMarkup(createElement(Rail, { section: 'share' }));
  assert.match(rail, /<a href="\/admin\/contact" class="c-rail__item" aria-current="page">.*Settings/);
  assert.equal(rail.match(/aria-current="page"/g)?.length, 1);
  assert.equal(rail.match(/<a /g)?.length, 6);
});

test('an address with no section, or one we do not know, opens the overview', () => {
  assert.equal(sectionOf('/admin/advanced'), 'advanced');
  for (const path of ['/admin', '/admin/nothing', '/admin/share/x', '/']) assert.equal(sectionOf(path), 'overview');
});

test('A SOCIAL LINK ALREADY SAVED OPENS THE LINKS, and the four main details do not', () => {
  assert.equal(hasLinks({ phone: '1', email: 'a@b.c', website: 'https://m.org/', address: 'x' }), false);
  for (const id of ['whatsapp', 'instagram', 'facebook', 'x', 'youtube', 'telegram']) assert.equal(hasLinks({ [id]: 'https://x.org/' }), true, id);
});

test('a switch says whether it is on', () => {
  const on = renderToStaticMarkup(createElement(Toggle, { checked: true, onChange: () => undefined, label: 'Marks' }));
  assert.match(on, /type="button" role="switch" aria-checked="true" aria-label="Marks" class="toggle is-on"/);
});

test('LIGHT MODE TEXT AND BUTTONS PASS AA', () => {
  const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
  const light = css.slice(css.indexOf('[data-theme="light"] {'));
  const token = (name: string) => new RegExp(`--${name}: (#[0-9A-Fa-f]{6});`).exec(light)![1];
  const luminance = (hex: string) =>
    [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  assert.ok(ratio(token('color-btn'), token('color-on-primary')) >= 4.5);
  for (const ink of ['color-primary', 'color-success-ink', 'color-warning-ink', 'color-danger-ink']) {
    // The overlay is the darkest ground light mode puts text on.
    assert.ok(ratio(token(ink), token('color-surface-overlay')) >= 4.5, ink);
  }
});

// ── Donation appeals ─────────────────────────────────────────────────────────

type Data = NonNullable<Parameters<typeof AppealsCard>[0]['data']>;
type Item = Data['items'][number];

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id,
  url: `https://m.org/donations/${id}`,
  title: `Appeal ${id}`,
  health: 'ok',
  canShow: true,
  notReady: '',
  needsPayments: false,
  why: '',
  detail: '',
  testMode: false,
  localOnly: false,
  goalAmount: 0,
  raised: 0,
  currency: 'USD',
  ...over,
});
const link = (url: string, over: Partial<Item> = {}) => item('', { url, title: 'Elsewhere', ...over });
const appeals = (over: Partial<Data> = {}): Data => ({ source: { code: '', message: '' }, items: [], available: [], truncated: false, max: 12, ...over });
const drawAppeals = (data: Data | null, over: object = {}) =>
  renderToStaticMarkup(createElement(AppealsCard, { data, onSave: () => undefined, onAddLink: async () => '', onRecheck: () => undefined, ...over }));
const ids = (list: Item[]) => list.map((c) => c.id || c.url);
const linkBoxOpen = (html: string) => /<details class="disclosure appeal-link" open="">/.test(html);

test('moving an appeal is one step, and stops at the ends', () => {
  const list = [item('a'), item('b'), item('c')];
  assert.deepEqual(ids(moved(list, 2, -1)), ['a', 'c', 'b']);
  assert.deepEqual(ids(moved(list, 0, 1)), ['b', 'a', 'c']);
  assert.equal(moved(list, 0, -1), list);
  assert.equal(moved(list, 2, 1), list);
  assert.deepEqual(ids(list), ['a', 'b', 'c'], 'the list on screen is not changed under it');
});

test('turning one on or off moves it between the two lists at once', () => {
  const [a, b, c, l] = [item('a'), item('b'), item('c'), link('https://x.org/r')];
  const data = appeals({ items: [a, l], available: [b, c] });
  const on = arrange(data, [a, l, b]);
  assert.deepEqual([ids(on.items), ids(on.available)], [['a', 'https://x.org/r', 'b'], ['c']]);
  const off = arrange(data, [l]);
  assert.deepEqual([ids(off.items), ids(off.available)], [['https://x.org/r'], ['a', 'b', 'c']]);
  assert.deepEqual(ids(arrange(data, [a]).available), ['b', 'c'], 'a removed link is not offered again');
  const gone = appeals({ items: [item('d', { health: 'gone' }), item('e', { health: 'off' })] });
  assert.deepEqual(arrange(gone, []).available, []);
  assert.deepEqual([refOf(a), refOf(l)], [{ id: 'a' }, { link: 'https://x.org/r' }]);
});

test('CHOSEN APPEALS COME FIRST, each with a named switch and named arrows', () => {
  const html = drawAppeals(appeals({ items: [item('a', { goalAmount: 20000, raised: 8450 }), item('b')], available: [item('c')] }));
  assert.ok(html.indexOf('In the app, in this order') < html.indexOf('Appeal a'));
  assert.ok(html.indexOf('Appeal b') < html.indexOf('Not showing') && html.indexOf('Not showing') < html.indexOf('Appeal c'));
  assert.match(html, /aria-checked="true" aria-label="Show Appeal a in the app"/);
  assert.match(html, /aria-checked="false" aria-label="Show Appeal c in the app"/);
  assert.match(html, /aria-label="Move Appeal a up" title="Move up" disabled=""/);
  assert.match(html, /aria-label="Move Appeal a down" title="Move down">/);
  assert.match(html, /aria-label="Move Appeal b down" title="Move down" disabled=""/);
  assert.match(html, /\$8,450 raised of \$20,000/);
  assert.match(html, />2 showing</);
  assert.doesNotMatch(html, /<textarea/);
  assert.equal(linkBoxOpen(html), false);
  assert.doesNotMatch(drawAppeals(appeals({ items: [item('a')] })), /Move Appeal/, 'nothing to reorder');
});

test('twelve is the most, and it says why the other switches do nothing', () => {
  const html = drawAppeals(appeals({ items: Array.from({ length: 12 }, (_, i) => item(`i${i}`)), available: [item('c')] }));
  assert.match(html, /You have 12 in the app, which is the most it shows\. Turn one off/);
  assert.match(html, /aria-checked="false" aria-label="Show Appeal c in the app" disabled=""/);
  assert.doesNotMatch(html, /aria-checked="true" aria-label="[^"]*" disabled/, 'turning one off still works');
});

test('our own Donations opens in this tab, and somebody else’s site in a new one', () => {
  const html = drawAppeals(appeals({ items: [item('a'), link('https://x.org/r')] }));
  assert.match(html, /href="https:\/\/m\.org\/donations\/a" target="_top"/);
  assert.match(html, /href="https:\/\/x\.org\/r" target="_blank" rel="noopener noreferrer"/);
});

test('EVERY REASON AN APPEAL IS HIDDEN IS ON THE SCREEN', () => {
  const hidden = { canShow: false };
  const html = drawAppeals(
    appeals({
      items: [
        item('gone', { ...hidden, health: 'gone' }),
        item('off', { ...hidden, health: 'off' }),
        item('lost', { ...hidden, health: 'unreachable', why: 'Not in the list.' }),
        item('unpaid', { ...hidden, notReady: 'Card payments aren’t set up.' }),
        item('test', { testMode: true }),
      ],
    }),
  );
  for (const text of [/no longer exists in Donations/, /switched off in Donations/, /Not in the list\./, /Card payments aren’t set up\. It isn’t showing/, /takes no real money\. It is still showing/]) {
    assert.match(html, text);
  }
  assert.equal(html.match(/>Hidden</g)?.length, 4);
  assert.match(html, />1 of 5 showing</);
  assert.match(html, /aria-label="Remove Appeal gone"/, 'a deleted appeal has no switch to turn back on');
  assert.doesNotMatch(html, /Show Appeal gone/);
});

test('NOT SHARED ONLINE IS A WARNING, and nothing claims to be showing', () => {
  const html = drawAppeals(appeals({ source: { code: 'not_shared', message: 'Donations isn’t shared.' }, items: [item('a', { canShow: false, url: '' })] }));
  assert.match(html, /note--warn[\s\S]*Donations isn’t shared\./);
  assert.doesNotMatch(html, />Showing</);
  assert.match(html, />0 of 1 showing</);
  assert.doesNotMatch(html, /<a class="appeal-row__url"/, 'no address, no link to a blank one');
});

test('the link box is folded away unless it is the way in, or already used', () => {
  assert.equal(linkBoxOpen(drawAppeals(appeals())), false);
  for (const code of ['not_granted', 'target_not_installed', 'not_embedded']) {
    const html = drawAppeals(appeals({ source: { code, message: 'Install it.' } }));
    assert.equal(linkBoxOpen(html), true, code);
    assert.doesNotMatch(html, /note--warn/, 'not having Donations is not a fault');
    assert.doesNotMatch(html, /No appeals yet/);
  }
  assert.equal(linkBoxOpen(drawAppeals(appeals({ source: { code: 'timeout', message: 'Wait.' } }))), false);
  const html = drawAppeals(appeals({ items: [link('https://x.org/r')] }));
  assert.equal(linkBoxOpen(html), true);
  assert.match(html, /aria-label="Remove Elsewhere"/);
});

test('the empty, loading and failed screens each say which they are', () => {
  assert.match(drawAppeals(appeals()), /No appeals yet\. Create one in OpenMasjid Donations/);
  assert.match(drawAppeals(null), /class="spinner"/);
  const failed = drawAppeals(null, { error: 'No connection to the masjid right now.' });
  assert.match(failed, /role="alert"/);
  assert.doesNotMatch(failed, /spinner|No appeals yet/);
  assert.match(drawAppeals(appeals({ available: [item('a')], truncated: true })), /some may be missing/);
});

// ── The way back to OpenMasjidOS ─────────────────────────────────────────────

const { DashboardAddress, OsFix, OsLink, osAddress } = await import('./osLink');
const { Auth } = await import('./Auth');
const { TimetablePicker } = await import('./Timetable');
const at = (address: string, el: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(createElement(DashboardAddress.Provider, { value: address }, el));

test('THE DASHBOARD IS / THROUGH THE TUNNEL AND ITS OWN ADDRESS ON THE NETWORK', () => {
  assert.equal(osAddress('/', '/settings/remote', 'omos.example.org'), '/settings/remote');
  assert.equal(osAddress('http://192.168.1.31', '/', '192.168.1.31'), 'http://192.168.1.31/');
  // Reached by name: signed in there at that name, so the name is kept, with OpenMasjidOS's port.
  assert.equal(osAddress('http://192.168.1.31:8080', '/store', 'masjid.local'), 'http://masjid.local:8080/store');
  assert.equal(osAddress('https://os.example.org', '/', '192.168.1.31'), 'https://os.example.org/');
  for (const nowhere of ['', 'nonsense', 'javascript:alert(1)']) assert.equal(osAddress(nowhere, '/', 'x'), '', nowhere);
});

test('a hint is a link in this same tab, and plain words when there is nowhere to go', () => {
  const hint = createElement(OsLink, { to: '/alerts', children: 'Alerts' });
  assert.match(at('/', hint), /^<a class="text-link" href="\/alerts" target="_top">Alerts<\/a>$/);
  assert.equal(at('', hint), '<b>Alerts</b>');
});

test('the remote access steps open the pages they name', () => {
  const html = at('http://192.168.1.31', createElement(Panel, { section: 'overview', status: status({ enabled: false }), statusError: '', loadStatus: async () => undefined }));
  assert.match(html, /href="http:\/\/192\.168\.1\.31\/settings\/remote"/);
  assert.match(html, /href="http:\/\/192\.168\.1\.31\/apps\/companion"/);
});

test('a problem comes with a link to where it is put right, when there is one', () => {
  const fix = (code: string, app: 'display' | 'donations', address = '/') => at(address, createElement(OsFix, { code, app }));
  assert.match(fix('target_unreachable', 'display'), /href="\/apps\/display".*Open Display in OpenMasjidOS/);
  assert.match(fix('no_location', 'display'), /href="\/open\/display\?to=%2F%3Fpage%3Dtimetables"/);
  assert.match(fix('empty', 'display'), /href="\/open\/display\?to=%2F%3Fpage%3Dtimetables"/);
  assert.match(fix('empty', 'donations'), /href="\/open\/donations\?to=%2Fadmin%3Fgo%3Dappeals%26open%3Dnew"/);
  assert.match(fix('not_shared', 'donations'), /href="\/apps\/donations".*Open Donations in OpenMasjidOS/);
  assert.match(fix('not_granted', 'display'), /href="\/store".*Open the App Store/);
  assert.equal(fix('timeout', 'display'), '');
  assert.equal(fix('no_location', 'display', ''), '', 'standalone');

  const broken = { ...status().timetable, problem: { code: 'no_location', message: 'No location.', retryable: false } };
  assert.match(at('/', createElement(TimetablePicker, { status: broken, onChanged: () => undefined })), /No location\. <a class="text-link" href="\/open\/display\?to=%2F%3Fedit%3Dmain"/);
});

test('THE SIGN-IN PAGE LINKS TO THE DASHBOARD, and not to one that is not there', () => {
  const session = { authed: false, needsSetup: false, hasPassword: false, passwordAllowed: false };
  const page = (kind: 'use-dashboard' | 'platform-down', dashboard: string) =>
    at(dashboard, createElement(Auth, { state: { kind, session: { ...session, sso: { enabled: true, reachable: true, dashboard } } }, onSignedIn: () => undefined }));
  assert.match(page('use-dashboard', '/'), /<a class="btn btn--primary btn--block" href="\/">.*OpenMasjidOS dashboard<\/a>/);
  assert.doesNotMatch(page('use-dashboard', ''), /<a /);
  assert.doesNotMatch(page('platform-down', ''), /<a /);
});

// ── Jump links ───────────────────────────────────────────────────────────────

test('OUR LINKS INTO THE OTHER APPS ARE THE ONES IN THE SHARED CONTRACT', () => {
  assert.equal(DISPLAY.timetable('main'), '/open/display?to=%2F%3Fedit%3Dmain');
  assert.equal(DONATIONS.appeals, '/open/donations?to=%2Fadmin%3Fgo%3Dappeals');
  assert.equal(DONATIONS.newAppeal, '/open/donations?to=%2Fadmin%3Fgo%3Dappeals%26open%3Dnew');
  assert.equal(DONATIONS.payments, '/open/donations?to=%2Fadmin%3Fgo%3Dpayments');
  assert.equal(DONATIONS.appeal('a1'), '/open/donations?to=%2Fadmin%3Fgo%3Dappeals%26item%3Da1');
  // An id is data. One with an & in it must not become a second instruction to the other app.
  const to = new URL(DONATIONS.appeal('x&open=new#y'), 'http://os').searchParams.get('to')!;
  const there = new URL(to, 'http://app');
  assert.equal(there.searchParams.get('item'), 'x&open=new#y');
  assert.equal(there.searchParams.get('open'), null);
  assert.equal(there.hash, '');
});

test('only the section a link names acts on what it asks for', () => {
  assert.equal(focusFor('appeals', { pathname: '/admin/appeals/', search: '?focus=a%261' }), 'a&1');
  assert.equal(focusFor('contact', { pathname: '/admin/appeals', search: '?focus=contact' }), '');
  assert.equal(focusFor('contact', { pathname: '/admin/contact', search: '' }), '');
});

test('A LINK MADE BEFORE THE CONTACT FORM MOVED STILL FINDS IT', () => {
  assert.equal(movedTo('/admin/times', '?focus=contact'), '/admin/contact?focus=contact');
  assert.equal(focusFor('contact', { pathname: '/admin/contact', search: '?focus=contact' }), 'contact');
  for (const [path, search] of [['/admin/times', ''], ['/admin/times', '?focus=x'], ['/admin/contact', '?focus=contact']]) assert.equal(movedTo(path, search), '');
});

test('signing in leads back to the page that was asked for', () => {
  assert.equal(signInPath({ pathname: '/admin', search: '' }), '/');
  assert.equal(signInPath({ pathname: '/admin/appeals', search: '?focus=a1' }), openIn('companion', '/admin/appeals?focus=a1'));
});

test('AN APPEAL THAT IS NOT THERE IS SAID, and one that is gets pointed at with its switch untouched', () => {
  const list = appeals({ items: [item('a')], available: [item('b')] });
  assert.match(drawAppeals(list, { here: null }), /isn’t in this list/);
  const html = drawAppeals(list, { here: 'b' });
  assert.match(html, /<li id="row-b" tabindex="-1" class="appeal-row appeal-row--here">/);
  assert.equal(html.match(/appeal-row--here/g)!.length, 1);
  assert.match(html, /id="on-b"[^>]*aria-checked="false"|aria-checked="false"[^>]*id="on-b"|id="on-b" type="button" role="switch" aria-checked="false"/);
  assert.doesNotMatch(drawAppeals(list), /isn’t in this list|appeal-row--here/);
});

test('an appeal links to itself in Donations, and to payments only when those are the problem', () => {
  const draw = (over: Partial<Item>, address = '/') =>
    at(address, createElement(AppealsCard, { data: appeals({ items: [item('a', over)] }), onSave: () => undefined, onAddLink: async () => '', onRecheck: () => undefined }));
  assert.match(draw({}), /go%3Dappeals%26item%3Da"/);
  assert.doesNotMatch(draw({}), /go%3Dpayments/);
  assert.match(draw({ canShow: false, notReady: 'Payments.', needsPayments: true }), /go%3Dpayments/);
  assert.doesNotMatch(draw({ id: '' }), /%26item/, 'a pasted link is on some other box');
  assert.doesNotMatch(draw({ needsPayments: true, notReady: 'Payments.' }, ''), /\/open\//, 'standalone');
});

// ── Contact details from OpenMasjidOS ────────────────────────────────────────

const blank = { phone: '', email: '', address: '', website: '', whatsapp: '', instagram: '', facebook: '', x: '', youtube: '', telegram: '' };
const theirs = { phone: '555 0100', email: 'office@m.org', address: '', website: '' };
type Details = Parameters<typeof ContactFields>[0]['data'];
const contactData = (contact: Partial<typeof blank> = {}, os: Partial<Details['os']> = {}): Details => ({
  contact: { ...blank, ...contact },
  os: { known: true, on: false, fields: [], values: theirs, ...os },
});

test('ONLY WHAT WAS CHANGED IS SAVED, so a detail from OpenMasjidOS is never copied here', () => {
  const data = contactData({ email: 'me@m.org' }, { on: true, fields: ['phone'] });
  assert.deepEqual(changesIn(data, data.contact, ['phone']), {});
  assert.deepEqual(changesIn(data, { ...data.contact, x: 'x.com/m' }, ['phone']), { x: 'x.com/m' });
  assert.deepEqual(changesIn(data, data.contact, ['phone', 'email']), { fromOs: ['email'] });
  assert.deepEqual(changesIn(data, { ...data.contact, phone: '' }, []), { phone: '' }, 'cleared means hidden');
});

test('NOTHING FROM OPENMASJIDOS IS OFFERED AS CHOSEN UNTIL IT IS', () => {
  const form = (d: Details) => at('/', createElement(ContactFields, { data: d }));
  assert.match(form(contactData()), /role="switch" aria-checked="false"/);
  assert.doesNotMatch(form(contactData()), /555 0100/);
  const on = form(contactData({}, { on: true }));
  assert.match(on, /Use OpenMasjidOS’s: 555 0100/);
  assert.doesNotMatch(on, /value="555 0100"/);
  assert.match(form(contactData({}, { on: true, fields: ['phone'] })), /value="555 0100"/);
  assert.match(form(contactData({ phone: '1' }, { on: true })), /value="1"/);
  assert.doesNotMatch(form(contactData({}, { known: false })), /role="switch"/, 'an older OpenMasjidOS');
  assert.match(form(contactData({}, { on: true, values: { phone: '', email: '', address: '', website: '' } })), /href="\/settings\/profile"/);
});

test('changes bring up Undo and Save, and nothing to save shows neither', () => {
  const bar = (dirty: boolean) => renderToStaticMarkup(createElement(SaveBar, { dirty, saving: false, onUndo: () => undefined, onSave: () => undefined }));
  assert.equal(bar(false), '');
  assert.match(bar(true), />Undo<.*>Save changes</);
  assert.doesNotMatch(at('/', createElement(ContactFields, { data: contactData({ phone: '1' }) })), /Save changes/);
});
