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
type Info = NonNullable<Parameters<typeof TopBar>[0]['info']>;

const APPS = [
  { id: 'display', name: 'Display', running: true },
  { id: 'companion', name: 'Companion', running: true },
  { id: 'custom-notes', name: 'Notes', running: false },
];
const bar = (address: string, info?: Info) =>
  renderToStaticMarkup(createElement(DashboardAddress.Provider, { value: address }, createElement(TopBar, { info })));

test('UNDER OPENMASJIDOS THE BAR IS ITS BAR: home, the apps, this one lit, and the masjid', () => {
  const html = bar('/', { masjidName: 'Masjid <An-Noor>', apps: APPS });
  assert.match(html, /<a class="c-brand" href="\/" target="_top">.*OpenMasjidOS<\/a><a class="c-apptab c-apptab--home" href="\/" target="_top">/);
  assert.match(html, /href="\/open\/display" target="_top" aria-label="Display"/);
  assert.match(html, /href="\/open\/custom-notes" target="_top" aria-label="Notes \(stopped\)"/);
  assert.match(html, /<a href="\/companion\/admin" class="c-apptab c-apptab--on" aria-current="page">/);
  assert.equal(html.match(/aria-current/g)?.length, 1);
  assert.doesNotMatch(html, /\/open\/companion/, 'its own tab is this page');
  assert.match(html, /<bdi>Masjid &lt;An-Noor&gt;<\/bdi>/);
  assert.match(html, /clock-time/);
  assert.match(bar('http://192.168.1.31:8080', { masjidName: '', apps: APPS }), /href="http:\/\/omos\.example\.org:8080\/open\/display"/);
});

test('NO APP LIST still leaves the way home and this app’s own tab', () => {
  const html = bar('/', { masjidName: '', apps: null });
  assert.match(html, /c-apptab--home/);
  assert.equal(html.match(/class="c-apptab[ "]/g)?.length, 2);
  assert.match(html, /c-apptab--on/);
});

test('standalone carries this app’s own name and nowhere to go', () => {
  const html = bar('', { masjidName: 'M', apps: null });
  assert.match(html, /OpenMasjid Companion/);
  assert.doesNotMatch(html, /c-apptab|OpenMasjidOS|\/open\//);
});

test('NO LINK TO AN OPENMASJID APP OPENS A NEW TAB', () => {
  assert.doesNotMatch(bar('/', { masjidName: 'M', apps: APPS }), /_blank/);
  // The only new tabs in the panel: the source on GitHub, and a pasted link to somebody else's site.
  const uses = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8').match(/_blank/g)?.length ?? 0;
  assert.deepEqual(['AccountMenu.tsx', 'Appeals.tsx', 'osLink.tsx', 'Shell.tsx', 'Overview.tsx', 'Auth.tsx'].map((f) => uses(`./${f}`)), [1, 1, 0, 0, 0, 0]);
});

test('an app is known by its id, and a copy of one is still that app', () => {
  assert.equal(knownApp('custom-openmasjid-kiosk-2'), 'kiosk');
  assert.equal(knownApp('display'), 'display');
  for (const id of ['custom-kiosk', 'constructor', 'notes']) assert.equal(knownApp(id), undefined, id);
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
