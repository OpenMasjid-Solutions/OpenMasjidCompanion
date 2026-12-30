// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** The search in the top bar: this app's pages, announcements and appeals, then OpenMasjidOS's apps and
 *  pages. It looks and works like the one in OpenMasjidOS (console/shell/Search.tsx). */
import { useCallback, useContext, useEffect, useId, useRef, useState, type KeyboardEvent as KeyPress, type MouseEvent, type ReactNode } from 'react';
import { HandCoins, LayoutDashboard, Megaphone, Search as Glass, X } from 'lucide-react';
import { api } from '../api';
import { withBase } from '../base';
import { useDialog } from '../dialog';
import { navigate } from '../App';
import { AppSymbol, knownApp } from './AppSymbol';
import type { AppealsData } from './Appeals';
import { opensSearch, search, type Findable, type FindSection } from './find';
import type { PushStatus } from './Notifications';
import { DashboardAddress, osAddress } from './osLink';
import type { Listing } from './Scheduled';
import { SECTIONS, pathOf, type ShellApp } from './Shell';

/** Pages of OpenMasjidOS. Its devices, and what is inside its settings, it searches itself. */
const OS_PAGES: [label: string, path: string][] = [
  ['Home', '/'],
  ['Topology', '/topology'],
  ['Devices', '/devices'],
  ['Apps', '/apps'],
  ['App Store', '/store'],
  ['Alerts', '/alerts'],
  ['Files', '/files'],
  ['Settings', '/settings'],
  ['Masjid profile', '/settings/profile'],
  ['Appearance', '/settings/appearance'],
  ['Payments', '/settings/payments'],
  ['Messaging', '/settings/messaging'],
  ['Remote access', '/settings/remote'],
];

export interface Found extends Findable {
  id: string;
  icon: ReactNode;
  /** The small line under the name. */
  about: string;
  /** One of our own pages. Anything else has an `href`, and opens in this same tab. */
  to?: string;
  href?: string;
}

export interface Loaded {
  appeals: AppealsData | null;
  listing: Listing | null;
  recent: PushStatus['recent'];
}

/** Everything there is to find. `dashboard` is '' on its own, and then there is no OpenMasjidOS in it. */
export function findable(loaded: Loaded, apps: ShellApp[] | null, dashboard: string, hostname: string): FindSection<Found>[] {
  const os = (path: string) => osAddress(dashboard, path, hostname);
  const notices = new Map<string, string>([
    ...loaded.recent.map((r) => [r.text, 'Sent announcement'] as const),
    ...(loaded.listing?.schedules ?? []).map((s) => [s.text, 'Scheduled announcement'] as const),
  ]);
  const appeals = loaded.appeals ? [...loaded.appeals.items, ...loaded.appeals.available] : [];
  return [
    {
      title: 'Pages',
      items: SECTIONS.map(({ id, label, about, also, Icon }) => ({ id: `page ${id}`, icon: <Icon size={20} strokeWidth={1.5} aria-hidden="true" />, names: [label], also: [also], about, to: pathOf(id) })),
    },
    {
      title: 'Announcements',
      items: [...notices].map(([text, about], i) => ({ id: `notice ${i}`, icon: <Megaphone size={20} strokeWidth={1.5} aria-hidden="true" />, names: [text], also: [about], about, to: pathOf('notices') })),
    },
    {
      title: 'Appeals',
      items: appeals.map((a) => ({
        id: `appeal ${a.id || a.url}`,
        icon: <HandCoins size={20} strokeWidth={1.5} aria-hidden="true" />,
        names: [a.title || a.url],
        also: ['Donation appeal'],
        about: loaded.appeals!.items.includes(a) && a.canShow ? 'Showing in the app' : 'Not showing in the app',
        to: pathOf('appeals') + (a.id && `?focus=${encodeURIComponent(a.id)}`),
      })),
    },
    ...(dashboard
      ? [
          {
            title: 'Apps',
            items: (apps ?? [])
              .filter((a) => knownApp(a.id) !== 'companion')
              .map((a) => ({ id: `app ${a.id}`, icon: <AppSymbol id={a.id} />, names: [a.name], also: ['app'], about: a.running ? 'App' : 'App, stopped', href: os(`/open/${a.id}`) })),
          },
          {
            title: 'OpenMasjidOS',
            items: OS_PAGES.map(([label, path]) => ({ id: `os ${path}`, icon: <LayoutDashboard size={20} strokeWidth={1.5} aria-hidden="true" />, names: [label], also: ['OpenMasjidOS'], about: path.startsWith('/settings/') ? 'OpenMasjidOS settings' : 'OpenMasjidOS', href: os(path) })),
          },
        ]
      : []),
  ];
}

/** The last row, for what only OpenMasjidOS can look through. */
export const askOs = (dashboard: string, hostname: string, query: string): string =>
  dashboard && osAddress(dashboard, `/?search=1${query.trim() && `&q=${encodeURIComponent(query.trim())}`}`, hostname);

const typing = (el: Element | null) => !!el?.closest('input, textarea, select, [contenteditable]');

export function Search({ apps }: { apps: ShellApp[] | null }): JSX.Element {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !opensSearch(e, typing(document.activeElement))) return;
      // The same keys again put it away. Under any other dialog they do nothing.
      if (!open && document.querySelector('[role=dialog]')) return;
      e.preventDefault();
      setOpen(!open);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="c-roundbtn c-find__open"
        aria-label="Search"
        aria-haspopup="dialog"
        aria-keyshortcuts="/ Control+K Meta+K"
        title={`Search (/ or ${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl+K'})`}
        onClick={() => setOpen(true)}
      >
        <Glass size={16} strokeWidth={1.5} aria-hidden="true" />
        <span>Search</span>
        <kbd>/</kbd>
      </button>
      {open && <Palette apps={apps} onClose={close} />}
    </>
  );
}

function Palette({ apps, onClose }: { apps: ShellApp[] | null; onClose: () => void }): JSX.Element {
  const dashboard = useContext(DashboardAddress);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState('');
  const [loaded, setLoaded] = useState<Loaded>({ appeals: null, listing: null, recent: [] });
  /** Empty while it loads, then what there is to say about how that went. */
  const [note, setNote] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();

  useDialog(true, onClose, card);
  // After the dialog's own, which puts the focus on the card and remembers where it was.
  useEffect(() => box.current?.focus(), []);
  useEffect(() => {
    let alive = true;
    void Promise.all([
      api.get<AppealsData>('/api/admin/campaigns'),
      api.get<Listing>('/api/admin/announcements'),
      api.get<PushStatus>('/api/admin/push'),
    ]).then(([a, l, p]) => {
      if (!alive) return;
      setLoaded({ appeals: a.ok ? a.data : null, listing: l.ok ? l.data : null, recent: p.ok ? p.data.recent : [] });
      setNote(a.ok && l.ok && p.ok ? '' : 'Your announcements and appeals couldn’t all be loaded, so some may be missing here.');
    });
    return () => {
      alive = false;
    };
  }, []);

  const hostname = window.location.hostname;
  const sections = search(query, findable(loaded, apps, dashboard, hostname));
  const count = sections.reduce((n, s) => n + s.items.length, 0);
  const asked = query.trim() !== '';
  const elsewhere = askOs(dashboard, hostname, query);
  const ids = [...sections.flatMap((s) => s.items.map((i) => i.id)), ...(elsewhere ? ['elsewhere'] : [])];
  const at = Math.max(0, ids.indexOf(picked));

  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [at, query]);

  const onKeyDown = (e: KeyPress) => {
    const n = ids.length;
    if (!n || e.nativeEvent.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    const to = { ArrowDown: (at + 1) % n, ArrowUp: (at + n - 1) % n, Enter: at }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    if (e.key === 'Enter') list.current?.querySelector<HTMLElement>('[aria-selected=true]')?.click();
    else setPicked(ids[to]);
  };

  const row = (id: string, icon: ReactNode, name: string, about: string, where: { to?: string; href?: string }) => (
    <a
      key={id}
      id={`${listId}-${ids.indexOf(id)}`}
      role="option"
      aria-selected={ids[at] === id}
      tabIndex={-1}
      className="c-find__option"
      href={where.to ? withBase(where.to) : where.href}
      target={where.to ? undefined : '_top'}
      onClick={(e: MouseEvent) => {
        if (!where.to || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        onClose();
        navigate(where.to);
      }}
    >
      {icon}
      <span>
        <bdi>{name}</bdi>
        <small>{about}</small>
      </span>
    </a>
  );

  return (
    <div className="modal-scrim c-find__scrim" onClick={onClose} role="presentation">
      <div ref={card} tabIndex={-1} className="glass-raised modal c-find" role="dialog" aria-modal="true" aria-label="Search" onClick={(e) => e.stopPropagation()}>
        <div className="c-find__bar">
          <Glass size={16} strokeWidth={1.5} aria-hidden="true" />
          <input
            ref={box}
            type="text"
            role="combobox"
            aria-label="Search"
            aria-autocomplete="list"
            aria-expanded={ids.length > 0}
            aria-controls={ids.length > 0 ? listId : undefined}
            aria-activedescendant={ids.length > 0 ? `${listId}-${at}` : undefined}
            placeholder={dashboard ? 'Search this app and OpenMasjidOS' : 'Search this app'}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="go"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked('');
            }}
            onKeyDown={onKeyDown}
          />
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {ids.length > 0 && (
          // A press must not take the focus from the box: a phone's keyboard would fold away under the finger.
          <div ref={list} id={listId} role="listbox" aria-label="Results" className="c-find__list" onMouseDown={(e) => e.preventDefault()}>
            {sections.map(({ title, items }) => (
              <div key={title} role="group" aria-label={title}>
                <div className="c-find__title" aria-hidden="true">
                  {title}
                </div>
                {items.map((i) => row(i.id, i.icon, i.names[0], i.about, i))}
              </div>
            ))}
            {elsewhere && row('elsewhere', <Glass size={20} strokeWidth={1.5} aria-hidden="true" />, 'Search all devices & settings in OpenMasjidOS', asked ? `Looks for “${query.trim()}” there` : 'Opens its search', { href: elsewhere })}
          </div>
        )}
        <p role="status" className={asked && !count && note !== null ? 'c-find__note' : 'sr-only'}>
          {asked && note !== null && (count ? `${count} found` : 'Nothing in this app matches that.')}
        </p>
        {asked && note && <p className="c-find__note">{note}</p>}
      </div>
    </div>
  );
}
