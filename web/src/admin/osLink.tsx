// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** The way back to OpenMasjidOS: its dashboard, and the pages of it that our own hints name. */
import { createContext, useContext, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { DISPLAY, DONATIONS } from './jump';

/** What the server said (`sso.dashboard`): '/' through the tunnel, an address on the masjid's
 *  network, or '' when there is nowhere to go. */
export const DashboardAddress = createContext('');

const PRIVATE_IPV4 = /^(10|127|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$/;

/**
 * A page of OpenMasjidOS as this browser can open it, or ''.
 *
 * On the network we are told its address as a number, but somebody may have come here by name, and
 * OpenMasjidOS only knows them as signed in at the name they used. So this page's own host is kept,
 * with OpenMasjidOS's scheme and port.
 */
export function osAddress(dashboard: string, path: string, hostname: string): string {
  if (dashboard === '/') return path;
  try {
    const url = new URL(path, dashboard);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (PRIVATE_IPV4.test(url.hostname)) url.hostname = hostname;
    return url.href;
  } catch {
    return ''; // standalone, or an address that is not one
  }
}

export const useOsUrl = (path: string): string => osAddress(useContext(DashboardAddress), path, window.location.hostname);

/** Words that open a page of OpenMasjidOS, in a new tab so nothing typed here is lost. Plain words
 *  when there is nowhere to go. */
export function OsLink({ to, children }: { to: string; children: ReactNode }): JSX.Element {
  const href = useOsUrl(to);
  if (!href) return <b>{children}</b>;
  return (
    <a className="text-link" href={href} target="_blank" rel="noopener">
      {children}
      <ExternalLink size={12} aria-hidden="true" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

const NAMES = { display: 'Display', donations: 'Donations' };

/**
 * Where to put right what a note has just described. Nothing for a problem no page can fix.
 *
 * An app that is not answering, or is not shared, is put right in OpenMasjidOS; one that is running
 * and only missing something opens at the page where it is added.
 */
export function OsFix({ code, app, timetable = '' }: { code: string; app: keyof typeof NAMES; timetable?: string }): JSX.Element | null {
  if (!useOsUrl('/')) return null;
  switch (code) {
    case 'not_granted':
    case 'target_not_installed':
      return <OsLink to="/store">Open the App Store</OsLink>;
    case 'target_unreachable':
    case 'not_shared':
      return <OsLink to={`/apps/${app}`}>Open {NAMES[app]} in OpenMasjidOS</OsLink>;
    case 'no_location':
      return <OsLink to={timetable ? DISPLAY.timetable(timetable) : DISPLAY.timetables}>Open it in Display</OsLink>;
    case 'unknown_timetable':
      return <OsLink to={DISPLAY.timetables}>Open your timetables in Display</OsLink>;
    case 'empty':
      return app === 'display' ? (
        <OsLink to={DISPLAY.timetables}>Open your timetables in Display</OsLink>
      ) : (
        <OsLink to={DONATIONS.newAppeal}>Create an appeal in Donations</OsLink>
      );
    default:
      return null;
  }
}
