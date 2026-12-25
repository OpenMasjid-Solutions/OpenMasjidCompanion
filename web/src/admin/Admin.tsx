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
 * One page of cards, in the order a volunteer sets them up. The first is reaching the app from
 * outside the building, because everything else depends on it.
 */
import { useCallback, useEffect, useState } from 'react';
import { BellRing, CalendarClock } from 'lucide-react';
import { api } from '../api';
import { stripBase, withBase } from '../base';
import { navigate } from '../App';
import { BrandMark } from '../ui';
import type { AppInfo } from '../api';
import { useSession } from './session';
import { Auth } from './Auth';
import { AccountMenu } from './AccountMenu';
import { RemoteAccess, type RemoteStatus } from './RemoteAccess';
import { TimetablePicker, type TimetableStatus } from './Timetable';
import { Appearance, type PwaStatus } from './Appearance';
import { Poster, Share } from './Share';
import { Appeals } from './Appeals';
import { Notifications } from './Notifications';
import { Insights } from './Insights';
import { ContactForm } from './ContactForm';
import { CalcForm } from './CalcForm';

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
      <>
        <Topbar />
        <Auth state={state} onSignedIn={refresh} />
      </>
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
        onBack={() => navigate('/admin')}
      />
    );
  }

  return (
    <>
      {expired && <SignedOut onSignIn={refresh} busy={reloading} error={error} />}
      <Topbar>
        <AccountMenu username={session.username} version={version} onSignedOut={refresh} />
      </Topbar>
      <Panel username={session.username} status={status} statusError={statusError} loadStatus={loadStatus} />
    </>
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
    <div className="update" role="alert">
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
  username,
  status,
  statusError,
  loadStatus,
}: {
  username: string | undefined;
  status: AdminStatus | null;
  statusError: string;
  loadStatus: () => Promise<void>;
}): JSX.Element {
  const remote = status?.remote;
  const ready = !!remote?.enabled && !!status?.timetable.id;

  return (
    <main className="admin">
      <div className="page-head">
        <h1 className="page-title">{ready ? 'Your app' : 'Set up your app'}</h1>
        <p className="page-sub">
          {username ? `Signed in as ${username}.` : 'Signed in.'}{' '}
          {ready
            ? 'It’s ready to use. Change anything below whenever you need to.'
            : status
              ? 'Here’s what still needs doing before anyone can use this on their phone.'
              : ''}
        </p>
      </div>

      <div className="stack">
        {/* The one live step. Until this is done the rest cannot work, so it goes first and
            says why rather than sitting in a list of equals. */}
        {remote ? (
          <RemoteAccess status={remote} onChanged={loadStatus} />
        ) : statusError ? (
          <StatusFailed error={statusError} onRetry={loadStatus} />
        ) : (
          <section className="glass panel">
            <span className="spinner" />
          </section>
        )}

        {/* Standalone there is no Display to read from, so the honest thing is to say what is
            missing rather than show a picker that cannot be filled. */}
        {status &&
          (status.remote.configured ? (
            <TimetablePicker status={status.timetable} onChanged={loadStatus} />
          ) : (
            <NoDisplay />
          ))}
        {/* Only for a Display too old to say how it calculates (before 0.73). A newer one is
            the single place the method is set, and the Near me tab follows it. */}
        {status && !status.timetable?.calcFromDisplay && <CalcForm />}
        <Appeals onChanged={loadStatus} />

        {/* After the appeals and before the app's own appearance: it is masjid information
            rather than app configuration, and it belongs with the other things a volunteer
            knows off the top of their head. */}
        <ContactForm />
        {status?.pwa && <Appearance status={status.pwa} onChanged={loadStatus} />}

        {/* After the PWA card on purpose: reminders need the app on a phone, and the card
            above is where the admin is thinking about that. */}
        <Notifications />

        {remote && (
          <Share
            publicUrl={remote.publicUrl}
            enabled={remote.enabled}
            masjidName={status?.timetable.masjidName ?? ''}
            onPoster={() => navigate('/admin/poster')}
          />
        )}

        {/* After Share, deliberately. It is the answer to "did the poster work?", and it
            reads as that question only when it sits under the poster. */}
        {remote?.enabled && <Insights />}
      </div>

      {remote?.configured && <AlertCheck />}
    </main>
  );
}

export function Topbar({ children }: { children?: React.ReactNode }): JSX.Element {
  return (
    <header className="topbar">
      <a className="brand" href={withBase('/')}>
        <BrandMark />
        <b>OpenMasjid Companion</b>
      </a>
      <span className="spacer" />
      {children}
    </header>
  );
}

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
  const [result, setResult] = useState<string>('');

  const send = async () => {
    setSending(true);
    setResult('');
    const r = await api.post<{ result: string }>('/api/admin/alert/test');
    setResult(
      !r.ok
        ? r.error
        : r.data.result === 'sent'
          ? 'Sent. It should reach you wherever you route alerts in OpenMasjidOS.'
          : r.data.result === 'disabled_by_admin'
            ? 'OpenMasjidOS has this alert switched off, so nothing was sent. That’s a setting on their end, not a problem here.'
            : 'We couldn’t reach OpenMasjidOS to send it.',
    );
    setSending(false);
  };

  return (
    <section className="glass panel" style={{ marginBlockStart: '0.75rem' }}>
      <div className="card-head">
        <span className="panel-ico">
          <BellRing size={18} aria-hidden="true" />
        </span>
        <div className="card-head__main">
          <div className="row-between">
            <h2 className="section-title">Check your alerts reach you</h2>
          </div>
          <p className="card-body">
            If this app ever loses your prayer times, it tells you through OpenMasjidOS. Send a test now so you
            know that works before it matters.
          </p>
          {result && <p className="muted card-body">{result}</p>}
          <div className="card-actions">
            <button className="btn" onClick={send} disabled={sending}>
              {sending ? <span className="spinner" /> : 'Send a test alert'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The status could not be read. Without it the panel cannot say what is set up, so it says that
 *  rather than spinning for ever. */
function StatusFailed({ error, onRetry }: { error: string; onRetry: () => Promise<void> }): JSX.Element {
  const [busy, setBusy] = useState(false);
  return (
    <section className="glass panel" role="alert">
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

function NoDisplay(): JSX.Element {
  return (
    <section className="glass panel">
      <div className="card-head">
        <span className="panel-ico">
          <CalendarClock size={18} aria-hidden="true" />
        </span>
        <div className="card-head__main">
          <h2 className="section-title">Prayer timetable</h2>
          <p className="card-body">
            Your prayer times come from OpenMasjid Display, through OpenMasjidOS. This copy of the app isn&rsquo;t
            running under OpenMasjidOS, so there is no timetable for it to read. Install it from the OpenMasjidOS app
            store to connect the two.
          </p>
        </div>
      </div>
    </section>
  );
}
