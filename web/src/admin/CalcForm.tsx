// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * How the "Near me" tab calculates, by default, on every phone (Hasan, 2026-12-11).
 *
 * The masjid chooses so that somebody standing beside it sees calculated times that agree with
 * how it reckons. A musalli can still pick another method on their own phone (Settings), which
 * this card says, so a volunteer is not surprised by a phone that disagrees.
 *
 * Saves on change, like the Maghrib switch beside the timetable: two dropdowns are not a form.
 */
import { useEffect, useState } from 'react';
import { Calculator, Check } from 'lucide-react';
import { api } from '../api';
import { DEFAULT_CALC, METHODS, type Calc } from '../calc';
import { Note } from '../ui';

export function CalcForm(): JSX.Element {
  const [calc, setCalc] = useState<Calc | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void api.get<Calc>('/api/admin/calc').then((r) => {
      if (r.ok) setCalc(r.data);
      else {
        setCalc(DEFAULT_CALC);
        setError(r.error);
      }
    });
  }, []);

  const save = async (next: Calc) => {
    const before = calc;
    setCalc(next);
    setSaved(false);
    setError('');
    const r = await api.post<Calc>('/api/admin/calc', next);
    if (!r.ok) {
      setCalc(before); // put it back — it did not save
      setError(r.error);
    } else setSaved(true);
  };

  return (
    <section className="glass panel">
      <div className="card-head">
        <span className="panel-ico">
          <Calculator size={18} aria-hidden="true" />
        </span>
        <div className="card-head__main">
          <h2 className="section-title">Times near you</h2>
          <p className="card-body">
            The app opens on prayer times <b>calculated</b> for wherever the phone is &mdash; your own times from Display
            are on the <b>My Masjid</b> tab. Your version of OpenMasjid Display doesn&rsquo;t share its calculation method
            yet, so choose the one your masjid follows here; updating Display makes this automatic. A musalli can pick a
            different one on their own phone in Settings.
          </p>

          {!calc ? (
            <p className="card-body">
              <span className="spinner" />
            </p>
          ) : (
            <>
              <div className="field">
                <label className="label" htmlFor="admin-calc-method">
                  Calculation method
                </label>
                <select
                  id="admin-calc-method"
                  className="input"
                  value={calc.method}
                  onChange={(e) => void save({ ...calc, method: e.target.value as Calc['method'] })}
                >
                  {METHODS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="label" htmlFor="admin-calc-asr">
                  Asr
                </label>
                <select
                  id="admin-calc-asr"
                  className="input"
                  value={calc.asr}
                  onChange={(e) => void save({ ...calc, asr: e.target.value as Calc['asr'] })}
                >
                  <option value="standard">Standard (Shafiʿi, Maliki, Hanbali)</option>
                  <option value="hanafi">Hanafi</option>
                </select>
              </div>
            </>
          )}

          {error && <p className="form-error">{error}</p>}
          {saved && <Note icon={<Check size={16} aria-hidden="true" />}>Saved. Phones use it next time they open the app.</Note>}
        </div>
      </div>
    </section>
  );
}
