// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** How OpenMasjidOS wants every app's admin pages to look: `colorful` (each app in its own colour) or
 *  `plain`, and the clock in the top bar. Presentation only, so nothing here is trusted further. */
import { LAUNCH_HASH } from '../prefs';

export interface Clock {
  show: boolean;
  hour24: boolean;
  /** '' is this browser's own zone. */
  timezone: string;
}
export interface Look {
  style?: 'colorful' | 'plain';
  clock?: Clock;
}

const styleOf = (v: unknown): Look['style'] => (v === 'plain' || v === 'colorful' ? v : undefined);

/** What is known before anything has been fetched: from the address the dashboard opened us at, else
 *  what our server wrote into the page. */
export function launchLook(hash = LAUNCH_HASH, page: unknown = window.__OMOS_LOOK__): Look {
  const written = page as Look | undefined;
  let sent: { style?: unknown; s?: unknown } | null = null;
  try {
    const m = /[#&]omos=([^&]+)/.exec(hash);
    if (m) sent = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    // Not readable, so it says nothing.
  }
  const style = styleOf(sent?.style) ?? styleOf(sent?.s) ?? styleOf(new URLSearchParams(hash.slice(1)).get('s'));
  return { style: style ?? styleOf(written?.style), clock: written?.clock };
}

/** Exactly as OpenMasjidOS writes it (components/Clock.tsx). With nothing said, as this browser would. */
export function clockText(now: Date, clock?: Clock): { time: string; date: string } {
  const write = (timeZone?: string) => ({
    time: now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone, ...(clock && { hour12: !clock.hour24 }) }),
    date: now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone }),
  });
  try {
    return write(clock?.timezone || undefined);
  } catch {
    return write(); // a zone this browser does not know
  }
}
