// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** The console frame: what the top bar shows with and without OpenMasjidOS, and what its stylesheet
 *  may and may not touch. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as { window?: unknown }).window = { __OMOS_BASE__: '/companion', location: { hostname: 'omos.example.org', pathname: '/companion/admin', search: '' } };
const { ACCENTS } = await import('../prefs');
const { TopBar } = await import('./Shell');
const { DashboardAddress } = await import('./osLink');
const { knownApp } = await import('./AppSymbol');
const { clockText, launchLook } = await import('./look');
const { askOs, findable } = await import('./Search');
const { opensSearch, search } = await import('./find');
const { VisitsChart, scaleTop } = await import('./VisitsChart');
const { TodayTimes } = await import('./Overview');
type Info = NonNullable<Parameters<typeof TopBar>[0]['info']>;

const APPS = [
  { id: 'display', name: 'Display', running: true },
  { id: 'companion', name: 'Companion', running: true },
  { id: 'custom-notes', name: 'Notes', running: false },
];
const phoneRow = (html: string) => html.match(/<nav class="c-phone-apps c-phone-only" aria-label="Apps">.*?<\/nav>/)?.[0];
const bar = (address: string, info?: Info) =>
  renderToStaticMarkup(createElement(DashboardAddress.Provider, { value: address }, createElement(TopBar, { info })));

test('UNDER OPENMASJIDOS THE BAR IS ITS BAR: home, the apps, this one lit, and the masjid', () => {
  const html = bar('/', { masjidName: 'Masjid <An-Noor>', apps: APPS });
  assert.match(html, /<a class="c-brand" href="\/" target="_top">.*OpenMasjidOS<\/a><a class="c-apptab c-apptab--home" href="\/" target="_top">/);
  assert.match(html, /href="\/open\/display" target="_top" aria-label="Display"/);
  assert.match(html, /href="\/open\/custom-notes" target="_top" aria-label="Notes \(stopped\)"[^>]*>.*c-dot--off/);
  assert.match(html, /<a href="\/companion\/admin" class="c-apptab c-apptab--on" aria-current="page">/);
  assert.equal(html.match(/aria-current/g)?.length, 2, 'once in the bar and once in the phone row: only one is ever drawn');
  assert.doesNotMatch(html, /\/open\/companion/, 'its own tab is this page');
  assert.match(html, /<bdi>Masjid &lt;An-Noor&gt;<\/bdi>/);
  assert.match(html, /clock-time/);
  assert.match(bar('http://192.168.1.31:8080', { masjidName: '', apps: APPS }), /href="http:\/\/omos\.example\.org:8080\/open\/display"/);
});

test('NO APP LIST still leaves the way home and this app’s own tab', () => {
  const html = bar('/', { masjidName: '', apps: null });
  assert.match(html, /c-apptab--home/);
  assert.equal(html.replace(phoneRow(html)!, '').match(/class="c-apptab[ "]/g)?.length, 2);
  assert.equal(phoneRow(html)!.match(/class="c-apptab[ "]/g)?.length, 2);
  assert.match(html, /c-apptab--on/);
});

test('standalone carries this app’s own name and nowhere to go', () => {
  const html = bar('', { masjidName: 'M', apps: null });
  assert.match(html, /OpenMasjid Companion/);
  assert.doesNotMatch(html, /c-apptab|c-phone-apps|OpenMasjidOS|\/open\//);
});

test('ON A PHONE the bar says Companion, with home and every app in a row under it', () => {
  const html = bar('/', { masjidName: 'M', apps: APPS });
  for (const h of [html, bar('', { masjidName: 'M', apps: null })]) {
    assert.match(h, /<header class="c-topbar"><div class="c-topbar__start"><a [^>]*class="c-brand c-phone-only"[^>]*>.*?<\/svg>Companion<\/a>/);
  }
  const row = phoneRow(html)!;
  assert.ok(html.endsWith(row), 'under the bar, not in it');
  assert.match(row, /<a class="c-apptab" href="\/" target="_top" aria-label="Home"/);
  assert.match(row, /href="\/open\/display" target="_top" aria-label="Display"/);
  assert.match(row, /aria-label="Notes \(stopped\)"[^>]*>.*c-dot--off/);
  assert.match(row, /c-apptab--on" aria-current="page"/);
  const css = readFileSync(new URL('./admin.css', import.meta.url), 'utf8');
  assert.match(css, /\.c-brand:not\(\.c-phone-only\)/, 'and the OpenMasjidOS name is put away there');
  const phone = css.slice(css.lastIndexOf('@media (max-width: 899.98px) {'));
  assert.match(phone, /\.c-rail__item\[aria-current='page'\]::after \{ content: none; \}/, 'the open page has no line on its tab in the bottom bar');
});

test('NO LINK TO AN OPENMASJID APP OPENS A NEW TAB', () => {
  assert.doesNotMatch(bar('/', { masjidName: 'M', apps: APPS }), /_blank/);
  // The only new tabs in the panel: the source on GitHub (two places), a pasted link to somebody else's
  // site, and our own public app when the dashboard shows us in its page.
  const uses = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8').match(/_blank/g)?.length ?? 0;
  assert.deepEqual(['AccountMenu.tsx', 'Appeals.tsx', 'osLink.tsx', 'Shell.tsx', 'Overview.tsx', 'Auth.tsx', 'Search.tsx'].map((f) => uses(`./${f}`)), [2, 1, 0, 0, 1, 0, 0]);
});

test('an app is known by its id, and a copy of one is still that app', () => {
  assert.equal(knownApp('custom-openmasjid-kiosk-2'), 'kiosk');
  assert.equal(knownApp('display'), 'display');
  for (const id of ['custom-kiosk', 'constructor', 'notes']) assert.equal(knownApp(id), undefined, id);
});

// ── The look, before and after the first answer ──────────────────────────────

const launched = (payload: object, rest = '') => `#omos=${Buffer.from(JSON.stringify(payload)).toString('base64url')}${rest}`;

test('THE STYLE IS KNOWN ON THE FIRST FRAME: from the address, else the page', () => {
  for (const hash of [launched({ theme: 'dark', style: 'plain' }), launched({ s: 'plain' }), launched({}, '&s=plain')]) assert.equal(launchLook(hash, { style: 'colorful' }).style, 'plain', hash);
  assert.equal(launchLook('', { style: 'plain' }).style, 'plain');
  // Anybody can write an address, so only the two words count.
  for (const hash of ['', '#omos=%%%', '#omos=bnVsbA', launched({ style: '"><script>' })]) assert.equal(launchLook(hash, undefined).style, undefined, hash);
});

test('THE CLOCK IS OPENMASJIDOS’S: its zone, its 12 or 24 hours, or none at all', () => {
  const at = new Date('2026-12-30T20:05:00Z');
  const say = (timezone: string, hour24: boolean) => clockText(at, { show: true, hour24, timezone }).time;
  assert.match(say('Asia/Karachi', true), /^0?1:05$|^01:05$/);
  assert.match(say('Europe/London', false), /^0?8:05\s?PM$/i);
  assert.equal(say('', true), at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: false }), '"" is this browser’s own zone');
  assert.equal(say('Not/AZone', true), say('', true));
  const html = (clock?: object) => bar('/', { masjidName: '', apps: null, clock } as Info);
  assert.doesNotMatch(html({ show: false, hour24: false, timezone: '' }), /clock-widget/);
  assert.match(html(), /clock-widget/);
});

// ── The search ───────────────────────────────────────────────────────────────

const appeal = (id: string, title: string) => ({ id, title, url: '', health: 'ok', canShow: true, notReady: '', needsPayments: false, why: '', detail: '', testMode: false, localOnly: false, goalAmount: 0, raised: 0, currency: 'USD' }) as const;
const LOADED = {
  appeals: { source: { code: '', message: '' }, items: [appeal('a 1', 'New roof')], available: [appeal('a2', 'Food bank')], truncated: false, max: 12 },
  listing: { timezone: 'UTC', max: 20, maxChars: 200, audience: 1, schedules: [{ id: 1, text: 'Class tonight', repeat: 'daily' as const, time: '18:00', days: [], date: '', enabled: true, lastSentAt: 0, sentCount: 0, nextAt: null }] },
  recent: [{ text: 'The car park is closed', at: 1, sent: 2, audience: 2 }],
};
const find = (query: string, dashboard = '/') => search(query, findable(LOADED, APPS, dashboard, 'omos.example.org')).flatMap((s) => s.items.map((i) => i.to ?? i.href));

test('THE SEARCH FINDS THIS APP’S PAGES, NOTICES AND APPEALS, AND OPENMASJIDOS', () => {
  assert.equal(find('poster')[0], '/admin/share');
  assert.deepEqual(find('car park'), ['/admin/notices']);
  assert.deepEqual(find('class tonight'), ['/admin/notices']);
  assert.deepEqual(find('ROOF'), ['/admin/appeals?focus=a%201']);
  assert.deepEqual(find('food bank'), ['/admin/appeals?focus=a2']);
  assert.deepEqual(find('display')[0], '/open/display');
  assert.deepEqual(find('topology'), ['/topology']);
  assert.equal(find('remote access')[0], '/settings/remote');
  assert.deepEqual(find('   '), []);
  assert.ok(!find('companion').includes('/open/companion'), 'this app is already open');
});

test('on its own the search is of this app only', () => {
  assert.deepEqual(find('topology', ''), []);
  assert.deepEqual(find('notes', ''), []);
  assert.deepEqual(find('roof', ''), ['/admin/appeals?focus=a%201']);
  assert.equal(askOs('', 'h', 'x'), '');
  assert.equal(askOs('/', 'h', ' tv & hall '), '/?search=1&q=tv%20%26%20hall');
  assert.equal(askOs('http://192.168.1.31:8080', 'os.local', ''), 'http://os.local:8080/?search=1');
});

test('"/" is a letter while somebody is typing, and Ctrl+K never is', () => {
  const key = (over: object) => ({ key: '/', code: 'Slash', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over });
  assert.equal(opensSearch(key({}), false), true);
  assert.equal(opensSearch(key({}), true), false);
  assert.equal(opensSearch(key({ key: 'k', code: 'KeyK', ctrlKey: true }), true), true);
  assert.equal(opensSearch(key({ key: 'k', code: 'KeyK' }), false), false);
});

// ── The Overview's own drawings ──────────────────────────────────────────────

test('THE CHART DRAWS ONLY WHAT WAS COUNTED: no bar for a quiet day, no nought for one before it began', () => {
  const chart = (perDay: { day: string; count: number | null }[]) => renderToStaticMarkup(createElement(VisitsChart, { perDay }));
  const html = chart([{ day: '2026-12-01', count: null }, { day: '2026-12-02', count: 6 }, { day: '2026-12-03', count: 0 }, { day: '2026-12-04', count: 3 }]);
  assert.deepEqual([...html.matchAll(/class="c-chart__bar"[^>]*height="([\d.]+)"/g)].map((m) => Number(m[1])), [100, 50]);
  assert.equal(html.match(/<th scope="row">/g)?.length, 3);
  assert.match(html, /0 visits/);
  assert.match(html, /Counting began on/);
  assert.match(chart([{ day: '2026-12-01', count: null }]), /Nothing counted yet/);
  assert.doesNotMatch(chart([{ day: '2026-12-01', count: 0 }]), /c-chart__bar|NaN/);
  for (const [max, top] of [[0, 2], [1, 2], [3, 4], [5, 6], [9, 10], [10, 10], [11, 20], [101, 200], [950, 1000]]) assert.equal(scaleTop(max), top, String(max));
});

test('TODAY’S TIMES ARE THE ONES DISPLAY SENT, and an old copy says that it is', () => {
  const zone = 'Asia/Karachi';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
  const p = (adhan: string, iqamah: string | null) => ({ adhan, iqamah });
  const day = { date: today, hijri: { label: '1 Rajab' }, sunrise: '07:01', prayers: { fajr: p('05:31', '06:02'), dhuhr: p('12:33', '13:15'), asr: p('15:14', null), maghrib: p('17:46', '17:51'), isha: p('19:07', '20:08') }, jumuah: [] };
  const draw = (over: object) => renderToStaticMarkup(createElement(TodayTimes, { times: { configured: true, at: 1, stale: false, masjid: { name: 'M', timezone: zone, language: 'en', hourCycle: '24' as const }, days: [day], ...over } }));
  for (const time of ['05:31', '06:02', '07:01', '15:14', '17:51', '20:08', '1 Rajab']) assert.match(draw({}), new RegExp(time));
  assert.doesNotMatch(draw({}), /out of date/);
  assert.match(draw({ stale: true }), /out of date/);
  for (const none of [draw({ days: [{ ...day, date: '2020-01-01' }] }), draw({ masjid: null, days: [] })]) {
    assert.match(none, /no times for today/);
    assert.doesNotMatch(none, /<table/);
  }
});

// ── The stylesheet ───────────────────────────────────────────────────────────

const css = readFileSync(new URL('./admin.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Splits on the commas that are not inside brackets. */
const split = (list: string): string[] => {
  let depth = 0;
  return [...list].reduce<string[]>(
    (out, c) => {
      depth += c === '(' ? 1 : c === ')' ? -1 : 0;
      if (c === ',' && depth === 0) out.push('');
      else out[out.length - 1] += c;
      return out;
    },
    [''],
  );
};

test('THE PANEL’S STYLES CANNOT REACH A MUSALLI’S PAGE', () => {
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith('@'));
  assert.ok(selectors.length > 100);
  for (const s of selectors.flatMap(split)) assert.match(s, /\.(console|c-|st-|kpi|clock-widget)/, s.trim());
  assert.doesNotMatch(css, /@keyframes|:root|!important(?!;? *\})/);
  // ...and nothing of theirs uses those names.
  for (const f of ['../App.tsx', '../ui.tsx', '../Today.tsx', '../NearMe.tsx', '../Settings.tsx', '../Give.tsx', '../Qibla.tsx', '../Onboarding.tsx', '../Tabs.tsx', '../styles/app.css']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /["'. ](console|c|st|kpi|clock-widget)(-|["' ]?\{)[a-z]/, f);
  }
});

const tokens = (selector: string): Record<string, string> => {
  const block = css.split(`\n${selector} {`)[1]?.split('}')[0];
  assert.ok(block, selector);
  return Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6}|\d+%);/g)].map((m) => [m[1], m[2]]));
};
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a: string, b: string, share: number) =>
  `#${rgb(a).map((v, i) => Math.round(v * share + rgb(b)[i] * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
const luminance = (hex: string) =>
  rgb(hex)
    .map((v) => v / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('EVERY ACCENT IN BOTH THEMES PASSES AA', () => {
  const dark = tokens('.console');
  const light = { ...dark, ...tokens('[data-theme="light"] .console') };
  for (const [theme, base, prefix] of [['dark', dark, ''], ['light', light, '[data-theme="light"] ']] as const) {
    for (const accent of Object.keys(ACCENTS)) {
      const t = accent === 'cyan' ? base : { ...base, ...tokens(`${prefix}.console[data-accent="${accent}"]`) };
      const pass = (ink: string, ground: string, min = 4.5) => assert.ok(ratio(ink, ground) >= min, `${theme} ${accent}: ${ink} on ${ground} is ${ratio(ink, ground).toFixed(2)}`);
      for (const ground of ['bg', 'surface-1', 'surface-2', 'row-hover']) {
        for (const ink of ['text-1', 'text-2', 'text-3']) pass(t[ink], t[ground]);
        pass(t.accent, t[ground]);
        pass(t['control-line'], t[ground], 3);
      }
      for (const ink of ['text-4', 'ok', 'warn', 'bad']) for (const ground of ['bg', 'surface-1']) pass(t[ink], t[ground]);
      pass(t['on-accent'], t['accent-fill']);
      pass(t.accent, mix(t.accent, t.bg, parseInt(t['accent-soft-mix'], 10) / 100));
      pass(t['text-2'], mix(t['ok-fill'], t.bg, 0.18));
      pass(t['text-2'], mix(t['warn-fill'], t.bg, 0.22));
      for (const app of ['display', 'donations', 'students', 'kiosk', 'companion']) for (const ground of ['bg', 'surface-2']) pass(t[`app-${app}`], t[ground], 3);
    }
  }
});

test('COLOURFUL PASSES AA IN BOTH THEMES, WHATEVER ACCENT THE DASHBOARD HAS', () => {
  const plain = tokens('.console');
  const dark = tokens('[data-style="colorful"] .console');
  const light = tokens('[data-theme="light"][data-style="colorful"] .console');
  // Dark's rule matches in light as well, and comes later than light's own, so light must repeat it all.
  assert.deepEqual(Object.keys(dark).filter((k) => !(k in light)), []);
  // Coral, over every accent: it is later in the file and at least as particular.
  for (const s of ['.console[data-accent="gold"] {', '[data-theme="light"] .console[data-accent="gold"] {']) assert.ok(css.indexOf(s) < css.indexOf('[data-style="colorful"] .console {'));
  for (const [theme, t] of [['dark', { ...plain, ...dark }], ['light', { ...plain, ...tokens('[data-theme="light"] .console'), ...light }]] as const) {
    const pass = (ink: string, ground: string, min = 4.5) => assert.ok(ratio(ink, ground) >= min, `${theme}: ${ink} on ${ground} is ${ratio(ink, ground).toFixed(2)}`);
    const card = t['surface-1'];
    const soft = mix(t.accent, card, parseInt(t['accent-soft-mix'], 10) / 100);
    const band = mix(t.accent, card, 0.14);
    for (const ground of [t.bg, card, t['surface-2'], t['row-hover'], soft, band]) {
      for (const ink of ['text-1', 'text-2', 'text-3']) pass(t[ink], ground);
      pass(t['control-line'], ground, 3);
    }
    for (const ground of [t.bg, card, t['surface-2'], t['row-hover'], soft]) pass(t.accent, ground);
    for (const ink of ['text-4', 'ok', 'warn', 'bad']) for (const ground of [t.bg, card]) pass(t[ink], ground);
    pass(t['on-accent'], t['accent-fill']);
    pass(t['text-2'], mix(t['ok-fill'], card, 0.18));
    pass(t['text-2'], mix(t['warn-fill'], card, 0.22));
  }
});
