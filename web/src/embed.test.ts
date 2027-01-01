// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** The panel inside the dashboard's own page: who is believed, and what is said. This file's window is
 *  a frame; every other test file's is not, and those hold the app to being as it always was. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const OS = 'https://192.168.1.10';
const omos = (said: object) => `#omos=${Buffer.from(JSON.stringify(said)).toString('base64url')}`;

const at = { origin: `${OS}:8452`, protocol: 'https:', hostname: '192.168.1.10', pathname: '/', search: '', hash: omos({ embed: 1, parentOrigin: OS }) };
let posted: unknown[] = [];
const parent = { postMessage: (m: { ns: string; v: number }, to: string) => {
  const { ns, v, ...rest } = m;
  assert.deepEqual([ns, v, to], ['omos-embed', 1, OS]);
  posted.push(rest);
} };
const win = Object.assign(new EventTarget(), { __OMOS_BASE__: '/companion', __OMOS_OS__: 'http://192.168.1.10', location: at, parent, top: parent, self: {}, matchMedia: () => ({ matches: false }) });
const html = { dir: '', dataset: {}, style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, removeAttribute() {} };
const doc = Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: html, activeElement: null as unknown, querySelector: (): unknown => null, getElementById: () => null, querySelectorAll: () => [] });
const store = new Map<string, string>();
const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
let pushed = 0;
const go = (url: string) => void ([at.pathname, at.search = ''] = [url.split('?')[0], url.includes('?') ? url.slice(url.indexOf('?')) : '']);
const history = { state: null, pushState: (_s: unknown, _t: string, url: string) => (pushed++, go(url)), replaceState: (_s: unknown, _t: string, url: string) => go(url) };
class PopStateEvent extends Event {}
for (const [name, value] of Object.entries({ window: win, document: doc, location: at, history, sessionStorage: storage, localStorage: storage, PopStateEvent })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

const { OS_ORIGIN, adminPath, claimIn, isShown, shownStore, trustedParent } = await import('./embed');
const { connect, readMessage } = await import('./admin/frame');
const { navigate } = await import('./App');
const { prefsStore } = await import('./prefs');
const { Shell, TopBar } = await import('./admin/Shell');
const { clearFocus } = await import('./admin/jump');
at.hash = ''; // main.tsx's hydrate() has taken it out of the address by now

test('only the dashboard our own server names is trusted, spelled exactly', () => {
  const here = { protocol: 'https:', hostname: '192.168.1.10' };
  for (const os of ['http://192.168.1.10', 'https://192.168.1.10', 'http://openmasjid.local']) assert.equal(trustedParent(OS, os, here), OS, os);
  assert.equal(trustedParent('https://os.local:4443', 'https://os.local:4443', here), 'https://os.local:4443');
  for (const claim of [null, undefined, 1, '', '*', 'null', 'https://evil.test', `${OS}/`, `${OS}:8451`, 'http://192.168.1.10', `${OS}.evil.test`, 'https://192.168.1.10@evil.test']) {
    assert.equal(trustedParent(claim, 'http://192.168.1.10', here), '', String(claim));
  }
  assert.equal(trustedParent(OS, undefined, here), '', 'our server named nobody: direct, tunnel or standalone');
  assert.equal(trustedParent(OS, OS, { ...here, protocol: 'http:' }), '');
  assert.equal(claimIn(omos({ parentOrigin: OS })), null, 'no embed: 1');
  assert.equal(claimIn(omos({ embed: '1', parentOrigin: OS })), null);
  for (const hash of ['', '#omos=%%%', '#omos=bnVsbA']) assert.equal(claimIn(hash), null, hash);
  assert.equal(OS_ORIGIN, OS);
  assert.equal(store.get('omc-embed'), OS, 'kept, for a reload');
});

test('a musalli’s page is never shown in the dashboard', () => {
  for (const path of ['/', '/masjid', '/give', '/companion', '/companion/', '/administrator', '/onboarding?x=1']) assert.equal(adminPath(path), '/admin', path);
  assert.equal(adminPath('/companion/admin/appeals?focus=a'), '/admin/appeals?focus=a');
  assert.equal(adminPath('/admin?x=1'), '/admin?x=1');
});

test('no second top bar, and the rail stays', () => {
  const html = renderToStaticMarkup(createElement(Shell, { bar: createElement(TopBar), rail: createElement('nav', { className: 'c-rail' }), children: 'page' }));
  assert.match(html, /class="c-shell c-shell--framed console"/);
  assert.match(html, /c-rail/);
  assert.doesNotMatch(html, /c-topbar/);
});

test('a message counts only from that window and that origin, and cannot name another site', () => {
  const read = (data: unknown, from: object = {}) => readMessage({ origin: OS, source: parent, data, ...from }, OS, parent);
  const move = { ns: 'omos-embed', v: 1, type: 'navigate', path: '/admin/share' };
  assert.deepEqual(read(move), { type: 'navigate', path: '/admin/share' });
  for (const from of [{ origin: 'https://evil.test' }, { origin: `${OS}:8451` }, { origin: 'null' }, { source: {} }]) assert.equal(read(move, from), null);
  assert.equal(readMessage({ origin: '', source: parent, data: move }, '', parent), null);
  const seen = { ns: 'omos-embed', v: 1, type: 'visibility', visible: false };
  assert.deepEqual(read(seen), { type: 'visibility', visible: false });
  for (const from of [{ origin: 'https://evil.test' }, { origin: `${OS}:8451` }, { source: {} }]) assert.equal(read(seen, from), null);
  for (const visible of [undefined, null, 0, 'false']) assert.equal(read({ ...seen, visible }), null, String(visible));
  for (const bad of [null, 'x', { ...move, ns: 'x' }, { ...move, v: 2 }, { ...move, type: 'open-os' }]) assert.equal(read(bad), null);
  for (const path of ['https://evil.test', '//evil.test', '/\\evil.test', '/\t/evil.test', 'javascript:alert(1)', '', 5, `/${'a'.repeat(3000)}`]) assert.equal(read({ ...move, path }), null, String(path));
  assert.deepEqual(read({ ns: 'omos-embed', v: 1, type: 'appearance', theme: 'neon', accent: '"><script>', style: {}, lang: 5 }), { type: 'appearance', theme: undefined, accent: undefined, style: undefined, rtl: null });
});

test('THE CONVERSATION: ready, moves, links, search, unsaved, and being told', async () => {
  const styles: unknown[] = [];
  const said = () => posted.splice(0);
  const hear = (data: object, origin = OS) => win.dispatchEvent(Object.assign(new Event('message'), { origin, source: parent, data: { ns: 'omos-embed', v: 1, ...data } }));
  go('/companion/admin');
  const leave = connect(OS, (s) => styles.push(s));
  assert.deepEqual(said(), [{ type: 'ready', path: '/admin' }, { type: 'unsaved', dirty: false }]);

  navigate('/admin/appeals?focus=a1');
  assert.deepEqual(said(), [{ type: 'route', path: '/admin/appeals?focus=a1' }], 'without our prefix, which the dashboard does not have');
  clearFocus();
  assert.deepEqual(said(), [{ type: 'route', path: '/admin/appeals' }], 'or asking for the same appeal again would do nothing');

  pushed = 0;
  hear({ type: 'navigate', path: '/admin/share' });
  assert.equal(at.pathname, '/companion/admin/share');
  hear({ type: 'navigate', path: '/admin/share' });
  hear({ type: 'navigate', path: '/admin/times' }, 'https://evil.test');
  assert.equal(at.pathname, '/companion/admin/share');
  assert.deepEqual([pushed, said()], [0, []], 'being moved is not a move of its own');
  hear({ type: 'navigate', path: '/masjid' });
  assert.equal(at.pathname, '/companion/admin');
  assert.deepEqual(said(), [{ type: 'route', path: '/admin' }], 'not where it was sent, so it says where it is');

  hear({ type: 'appearance', theme: 'light', accent: 'gold', style: 'plain', lang: 'ur' });
  assert.deepEqual([prefsStore.get().theme, prefsStore.get().accent, styles, html.dir], ['light', 'gold', ['plain'], 'rtl']);
  hear({ type: 'appearance', theme: 'dark', lang: 'en' }, 'https://evil.test');
  assert.deepEqual([prefsStore.get().theme, html.dir], ['light', 'rtl']);

  // Kept loaded behind another app. 0 is what stops every timer, and a new number is what starts them again.
  let told = 0;
  const off = shownStore.subscribe(() => told++);
  const see = (visible: unknown, origin = OS) => (hear({ type: 'visibility', visible }, origin), [isShown(), shownStore.get(), told]);
  assert.deepEqual(see(true), [true, 1, 0], 'said after every `ready`, and not a return');
  assert.deepEqual(see(false, 'https://evil.test'), [true, 1, 0]);
  assert.deepEqual(see('false'), [true, 1, 0]);
  assert.deepEqual(see(false), [false, 0, 1]);
  assert.deepEqual(see(true, 'https://evil.test'), [false, 0, 1]);
  const tab = (state: string) => (Object.assign(doc, { visibilityState: state }), doc.dispatchEvent(new Event('visibilitychange')), [isShown(), shownStore.get(), told]);
  tab('hidden');
  assert.deepEqual(tab('visible'), [false, 0, 1], 'the browser tab is back, and we are still behind another app');
  assert.deepEqual(see(true), [true, 2, 2]);
  assert.deepEqual(tab('hidden'), [false, 0, 3]);
  assert.deepEqual(tab('visible'), [true, 3, 4]);
  off();
  assert.deepEqual([at.pathname, said()], ['/companion/admin', []], 'still on the same page');

  const click = (a: object, more: object = {}) => {
    const e = Object.assign(new Event('click', { cancelable: true }), { button: 0, ...more });
    Object.defineProperty(e, 'target', { value: { closest: () => a } });
    doc.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.equal(click({ origin: OS, pathname: '/open/donations', search: '?to=%2F', target: '_top' }), true);
  assert.equal(click({ origin: 'https://github.com', pathname: '/x', search: '', target: '_blank' }), false);
  assert.equal(click({ origin: OS, pathname: '/', search: '', target: '_top' }, { ctrlKey: true }), false, 'a new tab, as asked');
  assert.deepEqual(said(), [{ type: 'open-os', path: '/open/donations?to=%2F' }]);

  const press = (key: string, ctrlKey = false) => win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, code: '', ctrlKey, metaKey: false, altKey: false, shiftKey: false }));
  press('/');
  press('k', true);
  doc.activeElement = { closest: () => ({}) };
  press('/');
  press('k', true);
  doc.activeElement = null;
  doc.querySelector = () => ({});
  press('/');
  assert.deepEqual(said(), [{ type: 'search' }, { type: 'search' }], 'not while typing, nor under a dialog');

  const { holdUnsaved } = await import('./admin/unsaved');
  const one = holdUnsaved();
  const two = holdUnsaved();
  one();
  assert.deepEqual(said(), [{ type: 'unsaved', dirty: true }], 'once, however many forms');
  two();
  assert.deepEqual(said(), [{ type: 'unsaved', dirty: false }]);

  leave();
  assert.deepEqual(said(), [{ type: 'unsaved', dirty: false }]);
  navigate('/admin/times');
  hear({ type: 'navigate', path: '/admin/share' });
  assert.deepEqual([at.pathname, said()], ['/companion/admin/times', []]);
});
