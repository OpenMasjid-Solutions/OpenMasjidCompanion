// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * Choosing which of the masjid's timetables the app shows.
 *
 * The whole screen is a list and one button, but the states around it are the point: OpenMasjid
 * Display may not be installed, may not have granted access, may have no location set, or may
 * have had the chosen timetable deleted out from under us. Each of those needs a different
 * sentence and a different next step, and the server has already turned every one of them into
 * plain words (see `BrokerFailure` in fabric.ts) — so this component renders the message rather
 * than trying to interpret a code.
 *
 * `name` is the admin's own private label for a timetable ("Women's section"). This is the ONE
 * screen it belongs on; it is never shown to a musalli.
 */
import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Check, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { Note } from '../ui';
import { formatStamp } from '../dates';

export interface TimetableStatus {
  id: string;
  name: string;
  masjidName: string;
  timezone: string;
  days: number;
  at: number;
  stale: boolean;
  problem: { code: string; message: string; retryable: boolean } | null;
  /** What the month view counts as a jamā'ah change. */
  marks: { maghrib: boolean };
  /** Display (0.73+) says how it calculates, so the Near me tab follows it and Companion's own
   *  method card is hidden. */
  calcFromDisplay?: boolean;
}

interface ListResult {
  ok: boolean;
  reason: string;
  code: string;
  timetables: { id: string; name: string }[];
  chosen?: string;
}

export function TimetablePicker({ status, onChanged }: { status: TimetableStatus; onChanged: () => void }): JSX.Element {
  const [list, setList] = useState<ListResult | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  /** Held locally so the checkbox moves the instant it is clicked. The server is the truth and
   *  `onChanged` refetches it, but a checkbox that waits for a round trip feels broken. */
  const [maghrib, setMaghrib] = useState(status.marks.maghrib);
  useEffect(() => setMaghrib(status.marks.maghrib), [status.marks.maghrib]);

  const setMarks = async (on: boolean) => {
    setMaghrib(on);
    setError('');
    const r = await api.post('/api/admin/month-marks', { maghrib: on });
    if (!r.ok) {
      setError(r.error);
      setMaghrib(!on); // put it back — it did not save
      return;
    }
    onChanged();
  };

  const loadList = useCallback(async () => {
    const r = await api.get<ListResult>('/api/admin/timetables');
    if (r.ok) setList(r.data);
    else setError(r.error);
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const choose = async (id: string) => {
    setBusy(id);
    setError('');
    const r = await api.post('/api/admin/timetable', { id });
    if (!r.ok) setError(r.error);
    await loadList();
    onChanged();
    setBusy('');
  };

  const refresh = async () => {
    setBusy('refresh');
    setError('');
    const r = await api.post('/api/admin/timetable/refresh');
    if (!r.ok) setError(r.error);
    onChanged();
    setBusy('');
  };

  return (
    <section className="glass panel">
      <div className="card-head">
        <span className="panel-ico">
          <CalendarClock size={18} aria-hidden="true" />
        </span>
        <div className="card-head__main">
          <div className="row-between">
            <h2 className="section-title">Prayer timetable</h2>
            {status.id && !status.problem && <span className="badge badge--ok">Connected</span>}
            {status.problem && <span className="badge badge--warn">Needs attention</span>}
            {!status.id && !status.problem && <span className="badge badge--warn">Needed</span>}
          </div>

          <p className="card-body">
            Companion reads your times from OpenMasjid Display, so what a musalli sees on their phone is what is on
            the wall. These are the times on the <b>My Masjid</b> tab; nothing calculated is ever mixed into them.
          </p>

          {/* The server has already said what went wrong in plain words. Rendering its sentence
              beats re-deriving one from a code that would drift out of step with it. */}
          {status.problem && (
            <Note tone="warn">{status.problem.message}</Note>
          )}

          {/* Only when there is something to tap: with nothing to choose from, the notes below say so. */}
          {!status.id && list?.ok && list.timetables.length > 0 && (
            <Note tone="warn">
              No timetable chosen yet, so the app has no prayer times to show. Tap your masjid&rsquo;s timetable below.
            </Note>
          )}

          {!list && !error && <p className="card-body"><span className="spinner" /></p>}

          {list && !list.ok && <Note tone="warn">{list.reason}</Note>}

          {list?.ok && list.timetables.length === 0 && (
            <Note>You have no timetables in OpenMasjid Display yet. Create one there and it will appear here.</Note>
          )}

          {list?.ok && list.timetables.length > 0 && (
            <ul className="picker">
              {list.timetables.map((t) => {
                const chosen = t.id === status.id;
                return (
                  <li key={t.id}>
                    <button
                      className={chosen ? 'picker__item picker__item--on' : 'picker__item'}
                      onClick={() => void choose(t.id)}
                      disabled={!!busy}
                      aria-pressed={chosen}
                    >
                      <span className="picker__name">{t.name || t.id}</span>
                      {busy === t.id ? <span className="spinner" /> : chosen ? <Check size={17} aria-hidden="true" /> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {status.id && !status.problem && status.days > 0 && (
            <p className="card-body">
              Showing <b>{status.masjidName}</b> &mdash; {status.days} days of times, in {status.timezone}.
              {status.at ? ` Last read ${formatStamp(status.at)}.` : ''}
              {status.calcFromDisplay && ' The Near me tab calculates with the same method and Asr as this timetable.'}
            </p>
          )}

          {/* The month view's one decision. It lives here rather than on a settings screen of
              its own because it is a statement about THESE times, and an admin reading "12
              days of times, in America/New_York" is already thinking about them. */}
          {status.id && !status.problem && (
            <label className="switch">
              <input type="checkbox" checked={maghrib} onChange={(e) => void setMarks(e.target.checked)} />
              <span className="switch__main">
                <span className="switch__title">Mark Maghrib changes in the month view</span>
                <span className="switch__hint">
                  The month view marks the days your jamāʿah times change. Maghrib is left out by default, because most
                  masjids hold it a set few minutes after the adhan &mdash; so its time moves every single day on its own,
                  and marking that would mark every day. Turn this on if your Maghrib jamāʿah is a fixed time you set.
                </span>
              </span>
            </label>
          )}

          {error && <p className="form-error">{error}</p>}

          {status.id && (
            <div className="card-actions">
              <button className="btn" onClick={() => void refresh()} disabled={!!busy}>
                {busy === 'refresh' ? <span className="spinner" /> : <RefreshCw size={15} aria-hidden="true" />}
                Refresh now
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
