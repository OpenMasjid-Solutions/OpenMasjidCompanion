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

(globalThis as { window?: unknown }).window = { __OMOS_BASE__: '', location: { origin: 'https://x' } };
const { Panel, SignedOut, Topbar, sectionOf } = await import('./Admin');
const { hasLinks } = await import('./ContactForm');
const { Toggle } = await import('./Card');
const { Figures } = await import('./Insights');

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

const draw = (s: Status | null, statusError = '', section: Parameters<typeof Panel>[0]['section'] = 'times') =>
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

test('the panel carries the app’s own name', () => {
  const html = renderToStaticMarkup(createElement(Topbar));
  assert.match(html, /OpenMasjid Companion/);
  assert.match(html, /topclock-time/);
});

test('REMOTE ACCESS IS THE FIRST STEP UNTIL IT IS ON, THEN MOVES TO ADVANCED', () => {
  const off = status({ enabled: false });
  assert.equal(cards(off, 'times')[0], 'Turn on Remote access');
  assert.ok(!cards(off, 'advanced').includes('Turn on Remote access'));
  assert.deepEqual(cards(status(), 'times'), ['Prayer timetable', 'Contact details']);
  assert.deepEqual(cards(status(), 'advanced'), ['Shared over the internet', 'Month view', 'Test alert']);
  // The method is only ours to ask for when Display is too old to say it.
  assert.ok(cards(status({ calcFromDisplay: false }), 'advanced').includes('Near me times'));
});

test('one section is open and marked, and the rest are kept on the page but hidden', () => {
  const html = draw(status(), '', 'share');
  assert.equal(html.match(/aria-current="page"/g)?.length, 1);
  assert.match(html, /<a href="\/admin\/share" class="settings-nav__item is-active" aria-current="page"/);
  assert.equal(html.match(/<div class="stack" hidden="">/g)?.length, 4);
});

test('an address with no section, or one we do not know, opens the first', () => {
  assert.equal(sectionOf('/admin/advanced'), 'advanced');
  for (const path of ['/admin', '/admin/nothing', '/admin/share/x', '/']) assert.equal(sectionOf(path), 'times');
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
