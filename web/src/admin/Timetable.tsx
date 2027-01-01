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
import { useCallback, useContext, useEffect, useState } from 'react';
import { Check, Circle, CircleCheck, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { Note } from '../ui';
import { formatStamp } from '../dates';
import { Card, SettingRow, Toggle } from './Card';
import { Returned } from './frame';
import { DISPLAY } from './jump';
import { OsFix, OsLink, useOsUrl } from './osLink';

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

export function TimetablePicker({ status, onChanged }: { status: TimetableStatus; onChanged: () => void | Promise<void> }): JSX.Element {
  const [list, setList] = useState<ListResult | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const linked = !!useOsUrl('/');

  const loadList = useCallback(async () => {
    const r = await api.get<ListResult>('/api/admin/timetables');
    if (r.ok) setList(r.data);
    else setError(r.error);
  }, []);

  const returned = useContext(Returned);
  // Asked again when a problem comes or goes: the list has usually changed with it.
  useEffect(() => {
    void loadList();
  }, [loadList, status.problem?.code, returned]);

  const choose = async (id: string) => {
    setBusy(id);
    setError('');
    const r = await api.post('/api/admin/timetable', { id });
    if (!r.ok) setError(r.error);
    // Together: the list is a slow question to Display, and the page's heading must not wait for it.
    await Promise.all([onChanged(), loadList()]);
    setBusy('');
  };

  const refresh = async () => {
    setBusy('refresh');
    setError('');
    if (status.id) {
      const r = await api.post('/api/admin/timetable/refresh');
      if (!r.ok) setError(r.error);
    }
    await Promise.all([onChanged(), loadList()]);
    setBusy('');
  };

  return (
    <Card
      title="Prayer timetable"
      badge={
        status.problem ? (
          <span className="badge badge--warn">Needs attention</span>
        ) : status.id ? (
          <span className="badge badge--ok">Connected</span>
        ) : (
          <span className="badge badge--warn">Needed</span>
        )
      }
      sub="The times people see on My Masjid. They come from OpenMasjid Display, the same as on your wall."
    >
      {/* The server has already said what went wrong in plain words. Rendering its sentence
          beats re-deriving one from a code that would drift out of step with it. */}
      {status.problem && (
        <Note tone="warn">
          {status.problem.message} <OsFix code={status.problem.code} app="display" timetable={status.id} />
        </Note>
      )}

      {/* Only when there is something to tap: with nothing to choose from, the notes below say so. */}
      {!status.id && list?.ok && list.timetables.length > 0 && (
        <Note tone="warn">
          No timetable chosen yet, so the app has no prayer times to show. Press Choose on your masjid&rsquo;s timetable.
        </Note>
      )}

      {!list && !error && <p className="card-body"><span className="spinner" /></p>}

      {/* Once: with a timetable chosen, the note above usually says the same thing. */}
      {list && !list.ok && list.reason !== status.problem?.message && (
        <Note tone="warn">
          {list.reason} <OsFix code={list.code} app="display" />
        </Note>
      )}

      {list?.ok && list.timetables.length === 0 && (
        <Note>
          You have no timetables in OpenMasjid Display yet. Create one there, then check again here.{' '}
          <OsFix code="empty" app="display" />
        </Note>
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
                  {chosen ? <CircleCheck size={20} aria-hidden="true" /> : <Circle size={20} aria-hidden="true" />}
                  <span className="picker__name">{t.name || t.id}</span>
                  {busy === t.id ? (
                    <span className="spinner" />
                  ) : chosen ? (
                    <span className="badge badge--ok picker__state">
                      <Check size={13} aria-hidden="true" /> Selected
                    </span>
                  ) : (
                    <span className="picker__choose">Choose</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {status.id && !status.problem && status.days > 0 && (
        <p className="card-body">
          Showing <b>{status.masjidName}</b>, {status.days} days of times.
          {status.at ? ` Last updated ${formatStamp(status.at)}.` : ''}
          {linked && (
            <>
              {' '}
              <OsLink to={DISPLAY.timetable(status.id)}>Edit it in Display</OsLink>
            </>
          )}
        </p>
      )}

      {error && <p className="form-error">{error}</p>}

      {(status.id || error || (list && list.timetables.length === 0)) && (
        <div className="card-actions">
          <button className="btn" onClick={() => void refresh()} disabled={!!busy}>
            {busy === 'refresh' ? <span className="spinner" /> : <RefreshCw size={15} aria-hidden="true" />}
            {status.id ? 'Refresh now' : 'Check again'}
          </button>
        </div>
      )}
    </Card>
  );
}

/**
 * Which days the month view marks as a jamāʿah change.
 *
 * Maghrib is left out by default because most masjids hold it a set few minutes after the adhan,
 * so its time moves every day on its own and marking that would mark every day.
 */
export function MonthMarks({ status, onChanged }: { status: TimetableStatus; onChanged: () => void }): JSX.Element {
  const [error, setError] = useState('');

  /** Held locally so the switch moves the instant it is pressed. The server is the truth and
   *  `onChanged` refetches it, but a switch that waits for a round trip feels broken. */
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

  return (
    <Card title="Month view">
      <SettingRow
        title="Mark Maghrib changes"
        hint="Turn this on only if you set a fixed time for Maghrib. Otherwise every day would be marked."
      >
        <Toggle checked={maghrib} onChange={(on) => void setMarks(on)} label="Mark Maghrib changes" />
      </SettingRow>
      {error && <p className="form-error">{error}</p>}
    </Card>
  );
}
