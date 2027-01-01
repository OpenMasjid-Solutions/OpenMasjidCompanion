// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * What the panel and the dashboard say to each other while it is shown in the dashboard's page
 * (embed.ts decides whether it is). The same few messages in every OpenMasjid app: `omos-embed`, v 1.
 *
 * Sent only to the dashboard's origin, and believed only from that origin AND that window. Nothing a
 * message says is loaded as an address: `navigate` can only pick one of this panel's own pages.
 */
import { createContext } from 'react';
import { navigate } from '../App';
import { stripBase } from '../base';
import { adminPath, setShown } from '../embed';
import { prefsStore } from '../prefs';
import { opensSearch, typing } from './find';
import { ADDRESS_CHANGED } from './jump';
import type { Look } from './look';
import { anyUnsaved, onUnsaved } from './unsaved';

export type Said = { type: 'navigate'; path: string } | { type: 'visibility'; visible: boolean } | { type: 'appearance'; theme?: 'dark' | 'light'; accent?: string; style?: Look['style']; rtl: boolean | null };

/** One message, or null for anything that is not the dashboard speaking or that it may not say. */
export function readMessage(e: { origin: string; source: unknown; data: unknown }, os: string, parent: unknown): Said | null {
  if (!os || e.origin !== os || e.source !== parent) return null;
  const m = e.data as Record<string, unknown> | null;
  if (typeof m !== 'object' || m?.ns !== 'omos-embed' || m.v !== 1) return null;
  if (m.type === 'navigate') {
    const { path } = m;
    return typeof path === 'string' && path.length <= 2048 && /^\/(?![/\\])[\x21-\x7e]*$/.test(path) ? { type: 'navigate', path } : null;
  }
  if (m.type === 'visibility') return typeof m.visible === 'boolean' ? { type: 'visibility', visible: m.visible } : null;
  if (m.type !== 'appearance') return null;
  return {
    type: 'appearance',
    theme: m.theme === 'dark' || m.theme === 'light' ? m.theme : undefined,
    accent: typeof m.accent === 'string' && /^[a-z0-9-]{1,40}$/.test(m.accent) ? m.accent : undefined,
    style: m.style === 'plain' || m.style === 'colorful' ? m.style : undefined,
    rtl: typeof m.lang === 'string' ? /^(ar|fa|he|ur)\b/i.test(m.lang) : null,
  };
}

/** Changes when the dashboard has brought us back. Something may have been changed in another app
 *  meanwhile, and we were not loaded again, so what a page shows is asked for once more. */
export const Returned = createContext(0);

/** Joins the dashboard's page, until the returned function is called. */
export function connect(os: string, onStyle: (style: Look['style']) => void): () => void {
  const parent = window.parent;
  const post = (type: string, more: object = {}) => parent.postMessage({ ns: 'omos-embed', v: 1, type, ...more }, os);
  const here = () => stripBase(location.pathname) + location.search;

  /** Where the dashboard thinks we are. */
  let known = here();
  const report = () => {
    if (here() === known) return;
    known = here();
    post('route', { path: known });
  };

  const onMessage = (e: MessageEvent) => {
    const said = readMessage(e, os, parent);
    if (said?.type === 'navigate') {
      known = said.path;
      const to = adminPath(said.path);
      if (to !== here()) navigate(to, true); // its history has the step already
      report(); // only if we ended up somewhere else
    }
    if (said?.type === 'visibility') setShown(said.visible);
    if (said?.type === 'appearance') {
      const { theme, accent, style, rtl } = said;
      prefsStore.patch({ ...(theme && { theme }), ...(accent && { accent }) });
      if (style) onStyle(style);
      // Our words are only in English so far, so this is the layout and not `lang`.
      if (rtl !== null) document.documentElement.dir = rtl ? 'rtl' : 'ltr';
    }
  };
  /** A frame may not move the window it is in, so a link to the dashboard is handed over. */
  const onClick = (e: MouseEvent) => {
    const a = (e.target as Element | null)?.closest?.('a');
    if (!a || a.origin !== os || a.target === '_blank' || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    post('open-os', { path: a.pathname + a.search });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || typing(document.activeElement) || !opensSearch(e, false) || document.querySelector('[role=dialog]')) return;
    e.preventDefault();
    post('search');
  };

  window.addEventListener('message', onMessage);
  window.addEventListener('popstate', report);
  window.addEventListener(ADDRESS_CHANGED, report);
  window.addEventListener('keydown', onKey);
  document.addEventListener('click', onClick);
  const offUnsaved = onUnsaved((dirty) => post('unsaved', { dirty }));
  post('ready', { path: known });
  post('unsaved', { dirty: anyUnsaved() }); // after a reload the dashboard may remember the last page's answer
  return () => {
    window.removeEventListener('message', onMessage);
    window.removeEventListener('popstate', report);
    window.removeEventListener(ADDRESS_CHANGED, report);
    window.removeEventListener('keydown', onKey);
    document.removeEventListener('click', onClick);
    offUnsaved();
    post('unsaved', { dirty: false });
  };
}
