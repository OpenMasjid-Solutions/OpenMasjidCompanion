// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * Jump links: opening one app at the right page of another. They only ever OPEN something. Nothing
 * here, or at the other end, may save, send or switch anything until somebody presses it.
 */
import { stripBase } from '../base';

/** A page of another app, by way of OpenMasjidOS, which knows where each app lives. */
export const openIn = (app: string, to: string): string => `/open/${app}?to=${encodeURIComponent(to)}`;

/** Where each of our links goes. The other apps' pages are in the shared contract. */
export const DISPLAY = {
  timetables: openIn('display', '/?page=timetables'),
  timetable: (id: string) => openIn('display', `/?edit=${encodeURIComponent(id)}`),
};
export const DONATIONS = {
  appeals: openIn('donations', '/admin?go=appeals'),
  appeal: (id: string) => openIn('donations', `/admin?go=appeals&item=${encodeURIComponent(id)}`),
  newAppeal: openIn('donations', '/admin?go=appeals&open=new'),
  payments: openIn('donations', '/admin?go=payments'),
};

/** What a link to this section asked to be shown, or ''. */
export function focusFor(section: 'contact' | 'appeals', at: { pathname: string; search: string } = window.location): string {
  if (stripBase(at.pathname).replace(/\/+$/, '') !== `/admin/${section}`) return '';
  return new URLSearchParams(at.search).get('focus') ?? '';
}

/** The address was tidied without going anywhere. For the dashboard, when it shows us in its page. */
export const ADDRESS_CHANGED = 'omc-address';

/** Once shown, so refreshing the page does not do it again. */
export function clearFocus(): void {
  const q = new URLSearchParams(location.search);
  q.delete('focus');
  const rest = q.toString();
  history.replaceState(history.state, '', location.pathname + (rest && `?${rest}`) + location.hash);
  window.dispatchEvent(new Event(ADDRESS_CHANGED));
}

/** Where signing in should lead: straight back to this page, or the dashboard from the front one. */
export function signInPath(at: { pathname: string; search: string } = window.location): string {
  const path = stripBase(at.pathname).replace(/\/+$/, '');
  return path === '/admin' && !at.search ? '/' : openIn('companion', path + at.search);
}
