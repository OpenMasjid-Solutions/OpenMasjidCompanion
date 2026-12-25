// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * What the admin panel says, drawn to HTML with no browser.
 *
 * Effects do not run here, so each card shows its first state. That is enough for the thing worth
 * pinning: a volunteer is never told something is coming, spinning or done when it is not.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as { window?: unknown }).window = { __OMOS_BASE__: '', location: { origin: 'https://x' } };
const { Panel, SignedOut, Topbar } = await import('./Admin');
const { Figures } = await import('./Insights');

type Status = NonNullable<Parameters<typeof Panel>[0]['status']>;

function status(over: { id?: string; enabled?: boolean; configured?: boolean } = {}): Status {
  const { id = 'main', enabled = true, configured = true } = over;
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
    timetable: { id, name: id, masjidName: '', timezone: 'Europe/London', days: 30, at: 1, stale: false, problem: null, marks: { maghrib: false } },
    pwa: { appName: '', effectiveName: 'Masjid', icon: { source: 'bundled', at: 0, hasUpload: false } },
  };
}

const draw = (s: Status | null, statusError = '') =>
  renderToStaticMarkup(createElement(Panel, { username: 'admin', status: s, statusError, loadStatus: async () => undefined }));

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
  assert.match(draw(status()), />Your app</);
  assert.match(draw(status({ id: '' })), />Set up your app</);
  assert.match(draw(status({ enabled: false })), />Set up your app</);
});

test('A STATUS THAT CANNOT BE READ SAYS SO, WITH A WAY TO TRY AGAIN', () => {
  const html = draw(null, 'No connection to the masjid right now.');
  assert.match(html, /No connection to the masjid right now\./);
  assert.match(html, /Try again/);
  // …and does not claim the app is not under OpenMasjidOS, which it does not know.
  assert.doesNotMatch(html, /running under OpenMasjidOS/);
});

test('the visit figures come after the poster they are about', () => {
  const html = draw(status());
  const [share, using] = [html.indexOf('Put it on your noticeboard'), html.indexOf('using it')];
  assert.ok(share > 0 && using > share, `share at ${share}, figures at ${using}`);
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
  assert.match(renderToStaticMarkup(createElement(Topbar)), /OpenMasjid Companion/);
});
