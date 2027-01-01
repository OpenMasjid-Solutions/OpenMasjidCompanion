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
 * OpenMasjidOS's own console layout (Shell.tsx): its top bar, a rail of pages, and Settings with a
 * list of its own. What is rarely touched is under Settings, Advanced.
 */
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { stripBase } from '../base';
import { navigate } from '../App';
import { OS_ORIGIN, useShown } from '../embed';
import type { AppInfo } from '../api';
import { useSession } from './session';
import { Auth } from './Auth';
import { About, AccountMenu } from './AccountMenu';
import { Returned, connect } from './frame';
import type { Look } from './look';
import { RemoteAccess, type RemoteStatus } from './RemoteAccess';
import { MonthMarks, TimetablePicker, type TimetableStatus } from './Timetable';
import { Appearance, type PwaStatus } from './Appearance';
import { Poster, Share } from './Share';
import { Appeals } from './Appeals';
import { Announcements, Reminders, usePush } from './Notifications';
import { Overview } from './Overview';
import { MorePages, PageLink, Rail, SECTIONS, SettingsNav, Shell, TopBar, inSettings, movedTo, sectionOf, useShellInfo, type SectionId } from './Shell';
import { Insights } from './Insights';
import { Search } from './Search';
import { ContactForm } from './ContactForm';
import { CalcForm } from './CalcForm';
import { Card } from './Card';
import { DashboardAddress, OsLink } from './osLink';

interface AdminStatus {
  remote: RemoteStatus;
  timetable: TimetableStatus;
  pwa: PwaStatus;
}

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
  /** Counts every arrival, also at the page that is already open: a link may point at something on it. */
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    const on = () => {
      setSubRoute(stripBase(location.pathname).replace(/\/+$/, ''));
      setVisit((n) => n + 1);
    };
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  // After the listener above, which hears it.
  useEffect(() => {
    const to = movedTo(subRoute, location.search);
    if (to) navigate(to, true);
  }, [subRoute]);

  // Shown in the dashboard's page: it has the bar, and it says how we should look.
  const [told, setTold] = useState<Look['style']>();
  useEffect(() => (OS_ORIGIN ? connect(OS_ORIGIN, setTold) : undefined), []);

  const shellInfo = useShellInfo(signedIn && !OS_ORIGIN);
  // On the page itself, like the theme, and before the first frame is drawn. Off again on the way out:
  // the musalli's pages have a look of their own.
  const style = told ?? shellInfo.style ?? 'colorful';
  useLayoutEffect(() => {
    document.documentElement.dataset.style = style;
    return () => {
      delete document.documentElement.dataset.style;
    };
  }, [style]);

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

  // Back from behind another app. The session first, as ours may have run out meanwhile and asking is what
  // renews it. Its answer is not used: a sign-in screen here would throw away what was typed.
  const shown = useShown();
  const [returned, setReturned] = useState(0);
  useEffect(() => {
    if (shown < 2 || !signedIn) return;
    let here = true;
    void api.get('/api/session').then(() => {
      if (!here) return;
      setReturned(shown);
      void loadStatus();
    });
    return () => {
      here = false;
    };
  }, [shown]);

  /**
   * A timetable problem is put right in Display, often in another tab, and the server would only notice
   * at its next poll, up to fifteen minutes later. So while this page is saying something is wrong
   * it keeps asking: at once, on the way back to this tab, and every half minute.
   */
  const problem = !!shown && signedIn && !expired && !!status?.timetable.problem;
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
      <Shell>
        <main className="centre-wrap">
          <span className="spinner" />
        </main>
      </Shell>
    );
  }

  if (error && !state) {
    return (
      <Shell>
        <main className="centre-wrap">
          <section className="glass centre-card">
            <h1 className="centre-title">Can&rsquo;t reach this app</h1>
            <p className="centre-lead">{error}</p>
            <button className="btn btn--primary" onClick={refresh} disabled={reloading}>
              {reloading ? <span className="spinner" /> : 'Try again'}
            </button>
          </section>
        </main>
      </Shell>
    );
  }

  if (state && state.kind !== 'in') {
    return (
      <DashboardAddress.Provider value={OS_ORIGIN || state.session.sso.dashboard}>
        <Shell bar={<TopBar info={shellInfo} />}>
          <Auth state={state} onSignedIn={refresh} />
        </Shell>
      </DashboardAddress.Provider>
    );
  }

  const session = state!.session;
  const remote = status?.remote;
  const section = sectionOf(subRoute);

  // A sub-route rather than a card: the poster is laid out for a sheet of A4 and the print
  // stylesheet hides everything else on the page. Kept under /admin so it stays behind the
  // login — the public URL is not a secret, but the panel is not a place to wander into.
  if (subRoute === '/admin/poster') {
    return (
      <div className="console console--poster">
        <Poster
          publicUrl={remote?.publicUrl ?? ''}
          masjidName={status?.timetable.masjidName ?? ''}
          appName={status?.pwa.effectiveName ?? ''}
          onBack={() => navigate('/admin/share')}
        />
      </div>
    );
  }

  return (
    <DashboardAddress.Provider value={OS_ORIGIN || session.sso.dashboard}>
      <Shell
        bar={
          <TopBar info={shellInfo} search={<Search apps={shellInfo.apps} />}>
            <MorePages section={section} />
            <AccountMenu username={session.username} version={version} onSignedOut={refresh} />
          </TopBar>
        }
        rail={<Rail section={section} />}
        notice={expired && <SignedOut onSignIn={refresh} busy={reloading} error={error} />}
      >
        <Returned.Provider value={returned}>
          <Panel section={section} visit={visit} version={version} status={status} statusError={statusError} loadStatus={loadStatus} />
        </Returned.Provider>
      </Shell>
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
  visit = 0,
  version = '',
  status,
  statusError,
  loadStatus,
}: {
  section: SectionId;
  visit?: number;
  version?: string;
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
  const overview = section === 'overview';
  const { label, about, Icon } = SECTIONS.find((s) => s.id === section)!;

  // Each page starts at its top. Before anything a link asked to be shown, which waits for its data.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [section]);

  return (
    <main className="c-main" id="c-main" tabIndex={-1}>
      <div className="c-page">
        {inSettings(section) && <SettingsNav section={section} />}
        <div className={overview ? 'c-page__body c-page__body--wide' : 'c-page__body'} ref={body}>
          <div className="page-head">
            <span className="page-head__icon">
              <Icon size={20} strokeWidth={1.6} aria-hidden="true" />
            </span>
            <div>
              <h1 className="page-title">{!overview ? label : needed ? 'Set up your app' : 'Your masjid’s app'}</h1>
              <p className={overview ? 'page-sub' : 'page-sub page-sub--about'}>{overview ? sub : about}</p>
            </div>
          </div>
          {status ? (
            <Sections section={section} visit={visit} version={version} status={status} loadStatus={loadStatus} />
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

/** Every section, with only the open one showing: a half-typed announcement has to survive a look
 *  at another section, so the rest are hidden rather than taken away. */
function Sections({ section, visit, version, status, loadStatus }: { section: SectionId; visit: number; version: string; status: AdminStatus; loadStatus: () => Promise<void> }): JSX.Element {
  const { remote, timetable, pwa } = status;
  const remoteCard = <RemoteAccess status={remote} onChanged={loadStatus} />;
  /** What the reminder and announcement cards may be waiting for. */
  const watch = `${timetable.id} ${remote.enabled} ${useContext(Returned)}`;
  const push = usePush(watch);
  const panes: Record<SectionId, ReactNode> = {
    overview: (
      <Overview
        open={section === 'overview'}
        timetable={timetable}
        push={push}
        publicUrl={remote.enabled ? remote.publicUrl : ''}
        setup={
          <>
            {/* The first step until it is done, because nothing else works without it. Then it is
                rarely needed again, and moves to Advanced. */}
            {!remote.enabled && remoteCard}
            {remote.configured && !timetable.id && !timetable.problem && (
              <Card
                title="Choose your prayer timetable"
                badge={<span className="badge badge--warn">Needed</span>}
                sub="The app has no prayer times to show until you do."
              >
                <div className="card-actions">
                  <PageLink to="times" className="btn">
                    Open prayer times
                  </PageLink>
                </div>
              </Card>
            )}
          </>
        }
      />
    ),
    // Without OpenMasjidOS there is no Display to read from, and that card says so.
    times: remote.configured ? <TimetablePicker status={timetable} onChanged={loadStatus} /> : remoteCard,
    notices: <Announcements push={push} watch={watch} />,
    reminders: <Reminders push={push} />,
    contact: <ContactForm />,
    appeals: <Appeals visit={visit} onChanged={loadStatus} />,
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
        {OS_ORIGIN && <About version={version} />}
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

const ALERTS = <OsLink to="/alerts">OpenMasjidOS → Alerts</OsLink>;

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
