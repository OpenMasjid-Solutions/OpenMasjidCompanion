// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * "Is this app actually reachable from a phone?" — the first thing the setup flow has to
 * settle, and the one step a masjid cannot skip.
 *
 * Everything this app is FOR lives on the far side of the tunnel. The QR code on the
 * noticeboard, adding it to a home screen, prayer notifications — none of them exist over
 * plain HTTP on the masjid's LAN, because browsers do not give a non-secure page a service
 * worker or the Push API at all. So until Remote access is on and this app is shared, the
 * honest thing is to say so and stop, rather than to show a QR code that works for nobody
 * outside the building (CLAUDE.md §6.4).
 *
 * FOUR STATES, and the reason they are four rather than two:
 *
 *   not configured  — a standalone install with no OpenMasjidOS at all. Nothing is wrong.
 *   unreachable     — we could not ask. The setting may well already be correct.
 *   off             — we asked, and it is genuinely off. This is the blocking step.
 *   on              — done, and here is the address a musalli will actually use.
 *
 * Collapsing "unreachable" into "off" is the mistake worth naming: it sends a volunteer to
 * change a setting that was already right, and then tells them it did not work.
 */
import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../api';
import { Note } from '../ui';
import { Card } from './Card';

export interface RemoteStatus {
  configured: boolean;
  enabled: boolean;
  publicUrl: string;
  domain: string;
  basePath: string;
  reachable: boolean;
  checkedAt: number;
}

export function RemoteAccess({ status, onChanged }: { status: RemoteStatus; onChanged: () => void }): JSX.Element {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');

  const check = async () => {
    setChecking(true);
    setError('');
    const r = await api.post('/api/admin/site/refresh');
    if (!r.ok) setError(r.error);
    onChanged();
    setChecking(false);
  };

  const CheckButton = ({ label = 'Check again' }: { label?: string }) => (
    <button className="btn" onClick={check} disabled={checking}>
      {checking ? <span className="spinner" /> : <RefreshCw size={15} aria-hidden="true" />}
      {label}
    </button>
  );

  // ── Standalone: no platform, and nothing to fix ────────────────────────────
  if (!status.configured) {
    return (
      <Card title="Running on its own" badge={<span className="badge">Standalone</span>}>
        <p className="card-body">
          This copy isn&rsquo;t running under OpenMasjidOS, so it can&rsquo;t read your prayer timetable or be opened from
          outside your building.
        </p>
        <Note>
          To put prayer times on people&rsquo;s phones, install Companion from the OpenMasjidOS app store.
        </Note>
      </Card>
    );
  }

  // ── We could not ask ───────────────────────────────────────────────────────
  if (!status.reachable) {
    return (
      <Card title="Can’t reach OpenMasjidOS" badge={<span className="badge badge--warn">Unknown</span>}>
        <p className="card-body">
          We couldn&rsquo;t check if this app is shared over the internet, so it may already be set up. OpenMasjidOS is
          probably restarting.
        </p>
        {error && <p className="form-error">{error}</p>}
        <div className="card-actions">
          <CheckButton label="Try again" />
        </div>
      </Card>
    );
  }

  // ── On, and here is the address ────────────────────────────────────────────
  if (status.enabled) {
    return (
      <Card title="Shared over the internet" badge={<span className="badge badge--ok">On</span>}>
        <p className="card-body">
          Phones can open the app from anywhere, at this address.
        </p>
        <p className="url-chip tnum">{status.publicUrl}</p>
        <div className="card-actions">
          <CheckButton />
        </div>
      </Card>
    );
  }

  // ── Off: the blocking step ─────────────────────────────────────────────────
  return (
    <Card title="Turn on Remote access" badge={<span className="badge badge--warn">Needed</span>}>
      <p className="card-body">
        Phones outside your building can&rsquo;t open this app yet, so a poster would not work for them.
      </p>
      {/* Deliberately words, not a link. The dashboard's address is a LAN one that the browser
          reading this page may not be able to reach — sending someone to a link that times out
          is worse than telling them where to click. */}
      <ol className="steps">
        <li>
          In OpenMasjidOS, open <b>Settings → Remote access</b> and make sure it is on.
        </li>
        <li>
          Find <b>Companion</b> in your apps and tick <b>Share this app over the internet</b>.
        </li>
        <li>Come back here and press Check again.</li>
      </ol>
      {error && <p className="form-error">{error}</p>}
      <div className="card-actions">
        <CheckButton />
      </div>
    </Card>
  );
}
