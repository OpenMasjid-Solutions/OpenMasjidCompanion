// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * Are we inside the OpenMasjidOS dashboard's own page? It can show the admin panel in a frame under its
 * top bar, on the masjid's network only, from an HTTPS port that is another site to the browser.
 *
 * Settled once, before anything is drawn. All three must hold, or the app is exactly what it always was:
 * we are in a frame, the address we were opened at says so, and the page it names is the dashboard OUR
 * SERVER knows. The address alone proves nothing, as anybody can write one. What is said to that page is
 * in admin/frame.ts.
 */
import { useSyncExternalStore } from 'react';
import { stripBase } from './base';

declare global {
  interface Window {
    /** OpenMasjidOS's origin as our server knows it. Only written into a page asked for over the
     *  dashboard's own port (server.ts `onFramePort`), so never through the tunnel. */
    __OMOS_OS__?: string;
  }
}

/** `claimed`, when it is exactly the dashboard's origin, else ''. Another port of the same box is another app. */
export function trustedParent(claimed: unknown, os: string | undefined, here: { protocol: string; hostname: string }): string {
  if (typeof claimed !== 'string' || !os || here.protocol !== 'https:') return '';
  try {
    const known = new URL(os);
    // The box has more than one name, and the dashboard frames us at the one it was opened by.
    const names = [`https://${known.hostname}`, `https://${here.hostname}`];
    if (known.protocol === 'https:') names.push(known.origin);
    return names.includes(claimed) ? claimed : '';
  } catch {
    return '';
  }
}

/** The `parentOrigin` in `#omos=`, if it also says `embed: 1`. */
export function claimIn(hash: string): unknown {
  try {
    const said = JSON.parse(atob(/[#&]omos=([^&]+)/.exec(hash)![1].replace(/-/g, '+').replace(/_/g, '/')));
    return said.embed === 1 ? said.parentOrigin : null;
  } catch {
    return null;
  }
}

const KEY = 'omc-embed';

/** The dashboard we are shown in, or '' (nearly always). */
export const OS_ORIGIN: string = (() => {
  if (typeof window === 'undefined' || window.self === window.top) return '';
  try {
    // Kept for this tab: the address loses it, and a reload must not bring back the second top bar.
    const origin = trustedParent(claimIn(window.location.hash) ?? sessionStorage.getItem(KEY), window.__OMOS_OS__, window.location);
    if (origin) sessionStorage.setItem(KEY, origin);
    return origin;
  } catch {
    return ''; // no storage
  }
})();

// The dashboard keeps us loaded behind the app it is showing. The browser calls a page in a frame like
// that visible, so the dashboard says so itself (`visibility`, admin/frame.ts).
let wanted = true;
/** Can anybody see this page: the browser's answer, and the dashboard's when we are in its page. */
export const isShown = (): boolean => document.visibilityState === 'visible' && wanted;

let was = !OS_ORIGIN || isShown();
let times = 1;
const listeners = new Set<() => void>();
function check(): void {
  if (isShown() === was) return;
  was = !was;
  if (was) times++;
  for (const tell of listeners) tell();
}
if (OS_ORIGIN) document.addEventListener('visibilitychange', check);

/** What the dashboard says. */
export function setShown(visible: boolean): void {
  wanted = visible;
  check();
}

export const shownStore = {
  get: (): number => (was ? times : 0),
  subscribe(tell: () => void): () => void {
    listeners.add(tell);
    return () => void listeners.delete(tell);
  },
};

/** In the dashboard's page: 0 while nobody can see us, else how many times we have been shown. An effect
 *  that lists it stops in between and starts again after. Anywhere else it is always 1, so nothing changes. */
export function useShown(): number {
  return useSyncExternalStore(shownStore.subscribe, shownStore.get, () => 1);
}

/** Where a place in this app is inside the dashboard: always the admin panel, never what a musalli sees. */
export function adminPath(path: string): string {
  const own = stripBase(path);
  return /^\/admin(?:[/?]|$)/.test(own) ? own : '/admin';
}
