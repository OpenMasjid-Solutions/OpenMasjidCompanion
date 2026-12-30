// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * The frame round every admin page: OpenMasjidOS's own top bar and rail, so moving between the
 * dashboard and this app feels like one place. Copied from OpenMasjidOS packages/ui/src/console/shell:
 * change it there first.
 *
 * With no OpenMasjidOS there is no Home and no other apps, and the bar carries this app's own name.
 */
import { Fragment, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  BellRing,
  CalendarClock,
  EllipsisVertical,
  Gauge,
  HandCoins,
  House,
  MapPin,
  Megaphone,
  QrCode,
  Settings,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react';
import { withBase } from '../base';
import { navigate } from '../App';
import { usePrefs } from '../prefs';
import { AppSymbol, knownApp } from './AppSymbol';
import { Menu } from './Menu';
import { DashboardAddress, useOsUrl } from './osLink';

interface Section {
  id: string;
  label: string;
  Icon: LucideIcon;
}

/** The rail. The id is the end of the address: `/admin/notices`. */
const PAGES = [
  { id: 'overview', label: 'Overview', Icon: Gauge },
  { id: 'times', label: 'Prayer times', Icon: CalendarClock },
  { id: 'notices', label: 'Announcements', Icon: Megaphone },
  { id: 'appeals', label: 'Appeals', Icon: HandCoins },
  { id: 'reminders', label: 'Reminders', Icon: BellRing },
] as const satisfies readonly Section[];

/** The pages behind Settings, at the foot of the rail. */
const SETTINGS = [
  { id: 'contact', label: 'Contact details', Icon: MapPin },
  { id: 'share', label: 'Share & poster', Icon: QrCode },
  { id: 'advanced', label: 'Advanced', Icon: SlidersHorizontal },
] as const satisfies readonly Section[];

export const SECTIONS = [...PAGES, ...SETTINGS];
export type SectionId = (typeof SECTIONS)[number]['id'];

/** Plain `/admin`, and anything we don't know, is the overview. */
export const sectionOf = (path: string): SectionId => SECTIONS.find((s) => path === `/admin/${s.id}`)?.id ?? 'overview';
export const inSettings = (section: SectionId): boolean => SETTINGS.some((s) => s.id === section);
const pathOf = (id: SectionId): string => (id === 'overview' ? '/admin' : `/admin/${id}`);

/** The contact form had its place under Prayer times until it moved to Settings. A link made before
 *  that still finds it. */
export const movedTo = (path: string, search: string): string =>
  path === '/admin/times' && new URLSearchParams(search).get('focus') === 'contact' ? `/admin/contact${search}` : '';

/** A link to one of our own pages, without loading the panel again. */
export function PageLink({ to, current, className, children, onGo }: { to: SectionId; current?: boolean; className?: string; children: ReactNode; onGo?: () => void }): JSX.Element {
  const go = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return; // a new tab or window, as asked
    e.preventDefault();
    navigate(pathOf(to));
    onGo?.();
  };
  return (
    <a href={withBase(pathOf(to))} className={className} aria-current={current ? 'page' : undefined} onClick={go}>
      {children}
    </a>
  );
}

// ── Who else is here ─────────────────────────────────────────────────────────

export interface ShellApp {
  id: string;
  name: string;
  running: boolean;
}
export interface ShellInfo {
  masjidName: string;
  /** Null when OpenMasjidOS has not said: standalone, an older version, or not answering. */
  apps: ShellApp[] | null;
}
const NOTHING: ShellInfo = { masjidName: '', apps: null };

/** Asked on arrival and on the way back to this tab. A plain fetch and not `api`: this is only
 *  decoration, and one refused in the background must not raise "your sign-in has timed out". */
export function useShellInfo(signedIn: boolean): ShellInfo {
  const [info, setInfo] = useState(NOTHING);
  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(withBase('/api/admin/shell'), { credentials: 'same-origin' });
        const body = (await res.json()) as { data?: ShellInfo };
        if (alive && res.ok && body.data) setInfo(body.data);
      } catch {
        // The bar keeps what it had.
      }
    };
    void load();
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', load);
    };
  }, [signedIn]);
  return info;
}

// ── The bar ──────────────────────────────────────────────────────────────────

/** `target="_top"`: this tab, even when OpenMasjidOS shows us in a frame. */
const TOP = { target: '_top' } as const;

function AppTab({ app }: { app: ShellApp }): JSX.Element {
  const href = useOsUrl(`/open/${app.id}`);
  const label = app.running ? app.name : `${app.name} (stopped)`;
  return (
    <a className="c-apptab" href={href} {...TOP} aria-label={label} title={label}>
      <AppSymbol id={app.id} />
      <i className={app.running ? 'c-dot c-dot--ok' : 'c-dot'} aria-hidden="true" />
    </a>
  );
}

function OwnTab({ name }: { name: string }): JSX.Element {
  return (
    <PageLink to="overview" current className="c-apptab c-apptab--on">
      <AppSymbol id="companion" />
      <i className="c-dot c-dot--ok" aria-hidden="true" />
      <span className="sr-only">{name}</span>
    </PageLink>
  );
}

export function TopBar({ info = NOTHING, children }: { info?: ShellInfo; children?: ReactNode }): JSX.Element {
  const hosted = useContext(DashboardAddress) !== '';
  const home = useOsUrl('/');
  const apps = info.apps ?? [];
  const own = apps.find((a) => a.id === 'companion') ?? apps.find((a) => knownApp(a.id) === 'companion');
  const mask = `url(${withBase('/os-mark.png')}) center / contain no-repeat`;
  return (
    <header className="c-topbar">
      <div className="c-topbar__start">
        {hosted ? (
          <>
            <a className="c-brand" href={home} {...TOP}>
              <span className="c-brand__mark" style={{ WebkitMask: mask, mask }} aria-hidden="true" />
              OpenMasjidOS
            </a>
            <a className="c-apptab c-apptab--home" href={home} {...TOP}>
              <House size={20} strokeWidth={1.5} aria-hidden="true" />
              Home
            </a>
            <nav className="c-apptabs" aria-label="Apps">
              {!own && <OwnTab name="Companion" />}
              {apps.map((a) => (a === own ? <OwnTab key={a.id} name={a.name || 'Companion'} /> : <AppTab key={a.id} app={a} />))}
            </nav>
          </>
        ) : (
          <a className="c-brand" href={withBase('/')}>
            <AppSymbol id="companion" size={22} />
            OpenMasjid Companion
          </a>
        )}
      </div>
      <span className="c-masjid">
        <bdi>{info.masjidName}</bdi>
      </span>
      <div className="c-tray">
        <Clock />
        {children}
      </div>
    </header>
  );
}

/** The time and date where this computer is, as on every OpenMasjid settings page. */
function Clock(): JSX.Element {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 5_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="clock-widget" role="group" aria-label="Clock">
      <span className="clock-time">{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
      <span className="clock-date">{now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
    </div>
  );
}

/** On a phone the bar along the bottom has room for five, so the last page is in here. */
export function MorePages({ section }: { section: SectionId }): JSX.Element {
  return (
    <Menu
      label="More pages"
      className={section === 'reminders' ? 'c-phone-only c-phone-only--on' : 'c-phone-only'}
      icon={<EllipsisVertical size={16} strokeWidth={1.5} aria-hidden="true" />}
    >
      {(close) => (
        <PageLink to="reminders" className="menu-item" current={section === 'reminders'} onGo={close}>
          <BellRing size={16} aria-hidden="true" /> Reminders
        </PageLink>
      )}
    </Menu>
  );
}

// ── The rail, and Settings' own list ─────────────────────────────────────────

export function Rail({ section }: { section: SectionId }): JSX.Element {
  const item = (to: SectionId, label: string, Icon: LucideIcon, current: boolean) => (
    <PageLink to={to} current={current} className={to === 'reminders' ? 'c-rail__item c-rail__item--more' : 'c-rail__item'}>
      <Icon size={20} strokeWidth={1.6} aria-hidden="true" />
      <span className="c-rail__label">{label}</span>
    </PageLink>
  );
  return (
    <nav className="c-rail" aria-label="Pages">
      {PAGES.map(({ id, label, Icon }) => (
        <Fragment key={id}>{item(id, label, Icon, id === section)}</Fragment>
      ))}
      <hr aria-hidden="true" />
      {item(SETTINGS[0].id, 'Settings', Settings, inSettings(section))}
    </nav>
  );
}

export function SettingsNav({ section }: { section: SectionId }): JSX.Element {
  const nav = useRef<HTMLElement>(null);
  // On a phone the list is a strip that scrolls sideways, and the open page may be off the end.
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, and React would call it as a cleanup.
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [section]);
  return (
    <nav ref={nav} className="st-nav" aria-label="Settings sections">
      {SETTINGS.map(({ id, label, Icon }) => (
        <PageLink key={id} to={id} current={id === section}>
          <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
          {label}
        </PageLink>
      ))}
    </nav>
  );
}

/** The window itself. `bare` is for the screens before the panel: no rail, nothing to move between. */
export function Shell({ bar, rail, notice, children }: { bar?: ReactNode; rail?: ReactNode; notice?: ReactNode; children: ReactNode }): JSX.Element {
  const { accent } = usePrefs();
  return (
    <div className={rail ? 'c-shell console' : 'c-shell c-shell--bare console'} data-accent={accent}>
      {/* A button, not a "#" link: with our <base> that would leave the page. */}
      {rail && (
        <button type="button" className="c-skip btn btn--primary" onClick={focusMain}>
          Skip to the page
        </button>
      )}
      {bar}
      {rail}
      {notice && <div className="c-lost">{notice}</div>}
      {children}
    </div>
  );
}

export const focusMain = (): void => document.getElementById('c-main')?.focus();
