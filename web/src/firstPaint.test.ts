// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * The first frame, before any of our modules have loaded.
 *
 * `index.html` carries a small script that decides light or dark. It repeats rules that live in
 * prefs.ts and periodTheme.ts, and where they disagree somebody sees a flash, so the real script
 * is run here against each way of arriving. Then prefs.ts is loaded the same way and must agree.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';

const HTML = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const SCRIPT = /<script>([\s\S]*?)<\/script>/.exec(HTML)![1];

interface Arrival {
  path?: string;
  hash?: object;
  look?: object;
  stored?: object | string;
  phoneIsLight?: boolean;
}

function browser({ path = '/', hash, look, stored, phoneIsLight = false }: Arrival) {
  const attrs: Record<string, string> = {};
  const store = new Map<string, string>();
  if (stored) store.set('omc-prefs', typeof stored === 'string' ? stored : JSON.stringify(stored));
  const g = {
    document: {
      documentElement: {
        setAttribute: (k: string, v: string) => (attrs[k] = v),
        style: { setProperty: () => undefined, removeProperty: () => undefined },
      },
    },
    location: { pathname: path, search: '', hash: hash ? `#omos=${Buffer.from(JSON.stringify(hash)).toString('base64url')}` : '' },
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    history: { replaceState: () => undefined },
    matchMedia: () => ({ matches: phoneIsLight, addEventListener: () => undefined }),
    atob,
    __OMOS_LOOK__: look,
  };
  return { attrs, store, g: { ...g, window: g } };
}

const firstFrame = (a: Arrival) => {
  const b = browser(a);
  vm.runInNewContext(SCRIPT, b.g);
  return b.attrs;
};

let run = 0;
/** What prefs.ts settles on, for the same arrival. */
async function settled(a: Arrival) {
  const b = browser(a);
  for (const [k, v] of Object.entries(b.g)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  const { prefsStore } = (await import(`./prefs?run=${(run += 1)}`)) as typeof import('./prefs');
  prefsStore.hydrate();
  return b;
}

const ADMIN: [string, Arrival, 'light' | 'dark'][] = [
  ['a first visit, straight to the page', { path: '/admin' }, 'dark'],
  ['a first visit, and the dashboard is light', { path: '/admin', look: { theme: 'light', wallpaper: 'ocean' } }, 'light'],
  ['the dashboard has changed to dark since the last visit', { path: '/companion/admin/share', look: { theme: 'dark' }, stored: { theme: 'light', followOmos: true } }, 'dark'],
  ['the dashboard follows a phone that is light', { path: '/admin', look: { theme: 'system' }, phoneIsLight: true }, 'light'],
  ['the dashboard cannot be asked', { path: '/admin', stored: { theme: 'light', followOmos: true } }, 'light'],
  ['opened from a light dashboard, at the root', { path: '/', hash: { theme: 'light', wallpaper: 'ocean' } }, 'light'],
  ['saved settings that are not settings', { path: '/admin', stored: 'null' }, 'dark'],
];

for (const [name, arrival, theme] of ADMIN) {
  test(`NO FLASH: ${name}`, async () => {
    const first = firstFrame(arrival);
    assert.equal(first['data-theme'], theme);
    const { attrs } = await settled(arrival);
    assert.equal(attrs['data-theme'], theme, 'and the app agrees');
    if (first['data-wallpaper']) assert.equal(attrs['data-wallpaper'], first['data-wallpaper']);
  });
}

const WALLS: [string, Arrival, string][] = [
  ['nobody has chosen one', { path: '/admin' }, 'none'],
  ['the old default, saved by a browser that never followed a dashboard', { path: '/admin', stored: { wallpaper: 'aurora' } }, 'none'],
  ['OpenMasjidOS has none', { path: '/admin', look: { theme: 'dark', wallpaper: 'none' }, stored: { followOmos: true, wallpaper: 'ocean', wallpaperImage: 'https://x/y.png' } }, 'none'],
  ['OpenMasjidOS does not mention one', { path: '/admin', hash: { theme: 'dark' }, stored: { followOmos: true, wallpaper: 'ocean', wallpaperImage: 'https://x/y.png' } }, 'none'],
  ['an OpenMasjidOS that still has them', { path: '/admin', look: { theme: 'dark', wallpaper: 'ocean' } }, 'ocean'],
  ['OpenMasjidOS cannot be asked', { path: '/admin', stored: { followOmos: true, wallpaper: 'ocean' } }, 'ocean'],
];
for (const [name, arrival, wallpaper] of WALLS) {
  test(`BACKGROUND: ${name}`, async () => {
    assert.equal(firstFrame(arrival)['data-wallpaper'] ?? 'none', wallpaper); // index.html starts at none
    const { attrs, store } = await settled(arrival);
    assert.equal(attrs['data-wallpaper'], wallpaper, 'and the app agrees');
    if (wallpaper === 'none' && (arrival.look || arrival.hash)) assert.match(store.get('omc-prefs')!, /"wallpaperImage":""/);
  });
}

test('a real answer without a wallpaper clears it, and no answer changes nothing', async () => {
  await settled({ path: '/admin' });
  const { appearancePatch } = await import('./prefs');
  assert.deepEqual(appearancePatch({}), {});
  assert.deepEqual(appearancePatch({ accent: 'gold' }), { accent: 'gold', wallpaper: 'none', wallpaperImage: '' });
  assert.deepEqual(appearancePatch({ wallpaper: 'none', wallpaperImage: 'https://x/y.png' }), { wallpaper: 'none', wallpaperImage: '' });
  assert.equal(appearancePatch({ wallpaper: 'ocean', wallpaperImage: 'https://x/y.png' }).wallpaperImage, 'https://x/y.png');
});

test('A WALLPAPER IS NEVER DRAWN OVER THE MUSALLI’S SKY', async () => {
  await settled({ path: '/admin' });
  const { prefsStore } = await import('./prefs');
  prefsStore.patch({ wallpaper: 'ocean', wallpaperImage: 'https://x/y.png' });
  const { Scene } = await import('./ui');
  assert.match(renderToStaticMarkup(createElement(Scene, { sky: true })), /^<div class="sky"/);
  assert.match(renderToStaticMarkup(createElement(Scene, {})), /^<div class="scene-img"/);
});

test('the plain background has nothing on it, and its text passes AA', () => {
  assert.match(HTML, /<html[^>]* data-wallpaper="none"/);
  const css = (f: string) => fs.readFileSync(new URL(`./styles/${f}`, import.meta.url), 'utf8');
  assert.match(css('app.css'), /\[data-wallpaper="none"\] \.scene \{ background: var\(--color-surface\); \}/);
  assert.match(css('app.css'), /\[data-wallpaper="none"\] \.scene::after \{ content: none; \}/);
  assert.doesNotMatch(css('tokens.css'), /data-wallpaper="none"/, 'so the musalli’s pages are not touched');
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const theme of ['dark', 'light']) {
    const blocks = [...css('tokens.css').matchAll(new RegExp(`\\n\\[data-theme="${theme}"\\] \\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join('');
    const token = (name: string) => new RegExp(`${name}: (#[0-9A-Fa-f]{6})`).exec(blocks)![1];
    for (const ink of ['--ink-scene', '--ink-scene-muted', '--ink-scene-faint']) {
      const [hi, lo] = [light(token(ink)), light(token('--color-surface'))].sort((a, b) => b - a);
      assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, `${theme} ${ink}`);
    }
  }
});

test('ONLY THE LOOK LEAVES THE ADDRESS: where a link points stays', async () => {
  const urls: string[] = [];
  const b = browser({ path: '/companion/admin/appeals', hash: { theme: 'dark' } });
  Object.assign(b.g.location, { search: '?focus=a1', hash: `#tab&${b.g.location.hash.slice(1)}` });
  Object.assign(b.g.history, { replaceState: (_s: null, _t: string, url: string) => void urls.push(url) });
  for (const [k, v] of Object.entries(b.g)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  const { prefsStore } = (await import(`./prefs?run=${(run += 1)}`)) as typeof import('./prefs');
  prefsStore.hydrate();
  assert.deepEqual(urls, ['/companion/admin/appeals?focus=a1#tab']);
  // From the root the panel opens, and main.tsx must not lose the question on the way.
  assert.match(fs.readFileSync(new URL('./main.tsx', import.meta.url), 'utf8'), /withBase\(landing\) \+ location\.search \+ location\.hash/);
});

test('the musalli’s pages start dark, whatever the dashboard this browser once followed', () => {
  assert.equal(firstFrame({ path: '/', stored: { theme: 'light', followOmos: true } })['data-theme'], 'dark');
  assert.equal(firstFrame({ path: '/masjid', stored: { sky: 'light' } })['data-theme'], 'light', 'unless the reader chose light');
});

test('A LOOK THAT CAME WITH THE PAGE IS NOT KEPT, and one handed over by the dashboard is', async () => {
  const direct = await settled({ path: '/admin', look: { theme: 'light', wallpaper: 'ocean' } });
  assert.equal(direct.store.get('omc-prefs'), undefined);
  const handed = await settled({ path: '/', hash: { theme: 'light', wallpaper: 'ocean' } });
  assert.match(handed.store.get('omc-prefs')!, /"followOmos":true/);
});

// ── Saved times that have run out ────────────────────────────────────────────

test('A SAVED DAY IS NEVER CALLED TODAY WHEN IT IS NOT', async () => {
  Object.defineProperty(globalThis, 'window', { value: { location: { origin: 'https://x' } }, configurable: true, writable: true });
  const { Today } = await import('./Today');
  const prayer = { adhan: '05:00', iqamah: '05:30' };
  const day = (date: string) => ({
    date,
    hijri: { label: 'h' },
    sunrise: '06:21',
    prayers: { fajr: prayer, dhuhr: { adhan: '13:00', iqamah: '13:30' }, asr: { adhan: '17:00', iqamah: '17:30' }, maghrib: { adhan: '19:40', iqamah: '19:45' }, isha: { adhan: '21:00', iqamah: '21:30' } },
    jumuah: [],
  });
  const draw = (dates: string[]) =>
    renderToStaticMarkup(
      createElement(Today, {
        data: {
          configured: true,
          at: 1,
          stale: false,
          masjid: { name: 'Masjid An-Noor', timezone: 'UTC', hourCycle: '12', language: 'en' },
          days: dates.map(day),
        } as unknown as Parameters<typeof Today>[0]['data'],
      }),
    );
  const today = new Date().toISOString().slice(0, 10);
  assert.match(draw([today]), /arc__chip">Today</);
  assert.doesNotMatch(draw([today]), /aren’t here yet/);
  const old = draw(['2020-01-01', '2020-01-02']);
  assert.doesNotMatch(old, />Today</);
  assert.match(old, /Today’s times aren’t here yet/);
  assert.match(old, /January 2, 2020/, 'the nearest day, under its own date');
  assert.match(old, /hero__now" aria-live="polite">Masjid An-Noor</);
  assert.doesNotMatch(old, /time-row--(now|past)/);
});
