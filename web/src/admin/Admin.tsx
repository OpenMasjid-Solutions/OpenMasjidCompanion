// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * The admin panel.
 *
 * This module is LAZY-LOADED and must stay that way. The musalli half of this app is opened on
 * a phone, on masjid wifi, sometimes on one bar of mobile data, by someone who wants one number
 * — and the admin panel is used by one person, at a desk, a handful of times. Letting the panel
 * into the first load would make every musalli pay for it.
 *
 * OpenMasjidOS's own settings layout: a list of sections beside the cards of the one that is open.
 * The first holds what a volunteer sets up on day one, and what is rarely touched is under Advanced.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Bell, CalendarClock, Gift, QrCode, SlidersHorizontal } from 'lucide-react';
import { api } from '../api';
import { stripBase, withBase } from '../base';
import { navigate } from '../App';
import { BrandMark } from '../ui';
import type { AppInfo } from '../api';
import { useSession } from './session';
import { Auth } from './Auth';
import { AccountMenu } from './AccountMenu';
import { RemoteAccess, type RemoteStatus } from './RemoteAccess';
import { MonthMarks, TimetablePicker, type TimetableStatus } from './Timetable';
import { Appearance, type PwaStatus } from './Appearance';
import { Poster, Share } from './Share';
import { Appeals } from './Appeals';
import { Notifications } from './Notifications';
import { Insights } from './Insights';
import { ContactForm } from './ContactForm';
import { CalcForm } from './CalcForm';
import { Card } from './Card';
import { DashboardAddress, OsLink } from './osLink';

interface AdminStatus {
  remote: RemoteStatus;
  timetable: TimetableStatus;
  pwa: PwaStatus;
}

/** The sections, in the order they are listed. The id is the end of the address: `/admin/share`. */
const SECTIONS = [
  { id: 'times', label: 'Prayer times & masjid', Icon: CalendarClock },
  { id: 'notices', label: 'Announcements & reminders', Icon: Bell },
  { id: 'appeals', label: 'Donation appeals', Icon: Gift },
  { id: 'share', label: 'Share & poster', Icon: QrCode },
  { id: 'advanced', label: 'Advanced', Icon: SlidersHorizontal },
] as const;
export type SectionId = (typeof SECTIONS)[number]['id'];

/** Plain `/admin`, and anything we don't know, is the first section. */
export const sectionOf = (path: string): SectionId => SECTIONS.find((s) => path === `/admin/${s.id}`)?.id ?? 'times';

export default function Admin({ info }: { info: AppInfo | null }): JSX.Element {
  const { state, error, expired, reload } = useSession();
  const [reloading, setReloading] = useState(false);

  const refresh = useCallback(async () => {
    setReloading(true);
    await reload();
    setReloading(false);
  }, [reload]);

  const version = info?.version ?? '';
  const signedIn = state?.kind === 'in';

  /**
   * The panel's own sub-route.
   *
   * App collapses every `/admin/*` path to one route, so moving between the panel and the
   * poster does not change App's state and nothing there re-renders. Reading `location` during
   * render would therefore go stale the moment it mattered — so this listens for itself.
   */
  const [subRoute, setSubRoute] = useState(() => stripBase(location.pathname).replace(/\/+$/, ''));
  useEffect(() => {
    const on = () => setSubRoute(stripBase(location.pathname).replace(/\/+$/, ''));
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);

  // ── The state of everything this app depends on ────────────────────────────
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const loadStatus = useCallback(async () => {
    const r = await api.get<AdminStatus>('/api/admin/status');
    if (r.ok) setStatus(r.data);
    setStatusError(r.ok ? '' : r.error);
  }, []);
  useEffect(() => {
    if (signedIn) void loadStatus();
  }, [signedIn, loadStatus]);

  /**
   * A timetable problem is put right in Display, in another tab, and the server would only notice
   * at its next poll, up to fifteen minutes later. So while this page is saying something is wrong
   * it keeps asking: at once, on the way back to this tab, and every half minute.
   */
  const problem = signedIn && !expired && !!status?.timetable.problem;
  useEffect(() => {
    if (!problem) return;
    const again = async () => {
      if (document.hidden) return;
      await api.post('/api/admin/timetable/refresh');
      await loadStatus();
    };
    void again();
    const timer = setInterval(() => void again(), 30_000);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [problem, loadStatus]);

  // First load, before the session answer. Deliberately quiet — a flash of a login form for
  // someone who is already signed in is worse than a moment of nothing.
  if (!state && !error) {
    return (
      <main className="centre-wrap">
        <span className="spinner" />
      </main>
    );
  }

  if (error && !state) {
    return (
      <main className="centre-wrap">
        <section className="glass centre-card">
          <h1 className="centre-title">Can&rsquo;t reach this app</h1>
          <p className="centre-lead">{error}</p>
          <button className="btn btn--primary" onClick={refresh} disabled={reloading}>
            {reloading ? <span className="spinner" /> : 'Try again'}
          </button>
        </section>
      </main>
    );
  }

  if (state && state.kind !== 'in') {
    return (
      <DashboardAddress.Provider value={state.session.sso.dashboard}>
        <Topbar />
        <Auth state={state} onSignedIn={refresh} />
      </DashboardAddress.Provider>
    );
  }

  const session = state!.session;
  const remote = status?.remote;

  // A sub-route rather than a card: the poster is laid out for a sheet of A4 and the print
  // stylesheet hides everything else on the page. Kept under /admin so it stays behind the
  // login — the public URL is not a secret, but the panel is not a place to wander into.
  if (subRoute === '/admin/poster') {
    return (
      <Poster
        publicUrl={remote?.publicUrl ?? ''}
        masjidName={status?.timetable.masjidName ?? ''}
        appName={status?.pwa.effectiveName ?? ''}
        onBack={() => navigate('/admin/share')}
      />
    );
  }

  return (
    <DashboardAddress.Provider value={session.sso.dashboard}>
      {expired && <SignedOut onSignIn={refresh} busy={reloading} error={error} />}
      <Topbar>
        <AccountMenu username={session.username} version={version} onSignedOut={refresh} />
      </Topbar>
      <Panel section={sectionOf(subRoute)} status={status} statusError={statusError} loadStatus={loadStatus} />
    </DashboardAddress.Provider>
  );
}

/**
 * The sign-in from the dashboard lasts an hour, and people leave this page open for longer.
 *
 * A banner rather than the sign-in screen, because swapping the panel out would throw away
 * whatever they had typed. For somebody still signed in to OpenMasjidOS the button is all it
 * takes; for anyone else it leads to the sign-in screen.
 */
export function SignedOut({ onSignIn, busy, error }: { onSignIn: () => void; busy: boolean; error: string }): JSX.Element {
  return (
    <div className="update update--admin" role="alert">
      <span className="update__text">
        {error || 'Your sign-in has timed out, so your last change wasn’t saved. Sign in again, then repeat it.'}
      </span>
      <button className="btn btn--primary update__go" onClick={onSignIn} disabled={busy}>
        {busy ? <span className="spinner" /> : 'Sign in again'}
      </button>
    </div>
  );
}

/** Everything under the top bar. Takes its data as props so a test can draw it without a server. */
export function Panel({
  section,
  status,
  statusError,
  loadStatus,
}: {
  section: SectionId;
  status: AdminStatus | null;
  statusError: string;
  loadStatus: () => Promise<void>;
}): JSX.Element {
  const needed = !!status && !(status.remote.enabled && status.timetable.id);
  // Only claims what has been checked: not while loading, and not while a card says "Needs attention".
  const sub = needed
    ? 'Start with the steps marked Needed.'
    : !status
      ? 'Your prayer times, announcements and poster.'
      : status.timetable.problem
        ? 'Your prayer timetable needs attention.'
        : 'Everything is set up. Changes show the next time someone opens the app.';

  return (
    <main className="admin">
      <div className="page-head">
        <h1 className="page-title">{needed ? 'Set up your app' : 'Your masjid’s app'}</h1>
        <p className="page-sub">{sub}</p>
      </div>

      <div className="settings-layout">
        <Nav section={section} />
        <div className="settings-pane">
          {status ? (
            <Sections section={section} status={status} loadStatus={loadStatus} />
          ) : statusError ? (
            <StatusFailed error={statusError} onRetry={loadStatus} />
          ) : (
            <span className="spinner" />
          )}
        </div>
      </div>
    </main>
  );
}

function Nav({ section }: { section: SectionId }): JSX.Element {
  const active = useRef<HTMLAnchorElement>(null);
  // On a phone the list is a strip that scrolls sideways, and the open section may be off the end.
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, and React would call it as a cleanup.
    active.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [section]);
  return (
    <nav className="settings-nav" aria-label="Settings sections">
      {SECTIONS.map(({ id, label, Icon }) => (
        <a
          key={id}
          ref={id === section ? active : undefined}
          href={withBase(`/admin/${id}`)}
          className={id === section ? 'settings-nav__item is-active' : 'settings-nav__item'}
          aria-current={id === section ? 'page' : undefined}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return; // a new tab or window, as asked
            e.preventDefault();
            navigate(`/admin/${id}`);
            window.scrollTo(0, 0);
          }}
        >
          <Icon size={16} aria-hidden="true" />
          {label}
        </a>
      ))}
    </nav>
  );
}

/** Every section, with only the open one showing: a half-typed announcement has to survive a look
 *  at another section, so the rest are hidden rather than taken away. */
function Sections({ section, status, loadStatus }: { section: SectionId; status: AdminStatus; loadStatus: () => Promise<void> }): JSX.Element {
  const { remote, timetable, pwa } = status;
  const remoteCard = <RemoteAccess status={remote} onChanged={loadStatus} />;
  const panes: Record<SectionId, ReactNode> = {
    times: (
      <>
        {/* The first step until it is done, because nothing else works without it. Then it is
            rarely needed again, and moves to Advanced. */}
        {!remote.enabled && remoteCard}
        {/* Without OpenMasjidOS there is no Display to read from; the card above says so. */}
        {remote.configured && <TimetablePicker status={timetable} onChanged={loadStatus} />}
        <ContactForm />
      </>
    ),
    // Keyed, because both cards say what is missing and must ask again once it is there.
    notices: <Notifications key={`${timetable.id} ${remote.enabled}`} />,
    appeals: <Appeals onChanged={loadStatus} />,
    share: (
      <>
        <Share
          publicUrl={remote.publicUrl}
          enabled={remote.enabled}
          masjidName={timetable.masjidName}
          onPoster={() => navigate('/admin/poster')}
        />
        <Appearance status={pwa} onChanged={loadStatus} />
        {/* After the poster, deliberately: it is the answer to "did the poster work?" */}
        {remote.enabled && <Insights />}
      </>
    ),
    advanced: (
      <>
        {remote.enabled && remoteCard}
        {/* Only for a Display too old to say how it calculates (before 0.73). A newer one is
            the single place the method is set, and the Near me tab follows it. */}
        {!timetable.calcFromDisplay && <CalcForm />}
        {timetable.id && <MonthMarks status={timetable} onChanged={loadStatus} />}
        {remote.configured && <AlertCheck />}
      </>
    ),
  };
  return (
    <>
      {SECTIONS.map(({ id }) => (
        <div key={id} className="stack" hidden={id !== section}>
          {panes[id]}
        </div>
      ))}
    </>
  );
}

export function Topbar({ children }: { children?: ReactNode }): JSX.Element {
  return (
    <header className="topbar">
      <a className="brand" href={withBase('/')}>
        <BrandMark />
        <b>OpenMasjid Companion</b>
      </a>
      <span className="spacer" />
      <Clock />
      {children}
    </header>
  );
}

/** The time and date, as on every OpenMasjid settings page. */
function Clock(): JSX.Element {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="topclock tnum">
      <span className="topclock-time">{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
      <span className="topclock-date">
        {now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
      </span>
    </div>
  );
}

const ALERTS = <OsLink to="/settings/alerts">OpenMasjidOS → Settings → Alerts</OsLink>;

/**
 * "Will I actually be told when something breaks?"
 *
 * An alert channel is otherwise discovered to be misconfigured at the exact moment it was
 * needed. Where the alert is routed — email, a webhook, nothing at all — is chosen in
 * OpenMasjidOS and we cannot read it, so a round trip is genuinely the only way either of us
 * can find out that it works.
 *
 * "You've turned this alert off" is reported plainly rather than as a failure. It is the
 * admin's own setting, and this app has no business second-guessing it.
 */
function AlertCheck(): JSX.Element {
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<ReactNode>('');

  const send = async () => {
    setSending(true);
    setResult('');
    const r = await api.post<{ result: string }>('/api/admin/alert/test');
    setResult(
      !r.ok
        ? r.error
        : r.data.result === 'sent'
          ? <>Sent. It should reach you wherever {ALERTS} sends it.</>
          : r.data.result === 'disabled_by_admin'
            ? <>This alert is switched off, so nothing was sent. You can turn it on in {ALERTS}.</>
            : 'We couldn’t reach OpenMasjidOS to send it.',
    );
    setSending(false);
  };

  return (
    <Card title="Test alert" sub="OpenMasjidOS tells you if this app loses your prayer times. Check that the message reaches you.">
      <div role="status">{result && <p className="card-body">{result}</p>}</div>
      <div className="card-actions">
        <button className="btn" onClick={send} disabled={sending}>
          {sending ? <span className="spinner" /> : 'Send a test alert'}
        </button>
      </div>
    </Card>
  );
}

/** The status could not be read. Without it the panel cannot say what is set up, so it says that
 *  rather than spinning for ever. */
function StatusFailed({ error, onRetry }: { error: string; onRetry: () => Promise<void> }): JSX.Element {
  const [busy, setBusy] = useState(false);
  return (
    <section className="glass-raised panel" role="alert">
      <h2 className="section-title">Couldn&rsquo;t check your setup</h2>
      <p className="card-body">{error}</p>
      <div className="card-actions">
        <button
          className="btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onRetry();
            setBusy(false);
          }}
        >
          {busy ? <span className="spinner" /> : 'Try again'}
        </button>
      </div>
    </section>
  );
}
