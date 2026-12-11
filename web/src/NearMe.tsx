// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * The "Near me" tab — the first thing the app opens on (Hasan, 2026-12-11).
 *
 * Prayer times for wherever the phone is: the town it is in, and the day's times CALCULATED for
 * that spot (calc.ts), drawn by the same screen the masjid's own timetable uses. The masjid's
 * real times — with its jamāʿah — are the My Masjid tab, and this page says so rather than letting
 * the two be confused.
 *
 * **Where the phone is stays on the phone, and only for this visit.** The position lives in a
 * module variable, like the Qibla bearing (bearing.ts): switching tabs does not ask again, and
 * closing the app forgets it. Only a rounded copy goes to the masjid's own server, and only to
 * get a town name back (server/src/place.ts).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { LocateFixed, MapPin, RotateCcw, TriangleAlert } from 'lucide-react';
import { api } from './api';
import { navigate } from './App';
import { withBase } from './base';
import { DEFAULT_CALC, calcDays, paramsFor, type Calc, type MasjidCalculation } from './calc';
import { usePrefs } from './prefs';
import { todayInZone } from './prayerTimes';
import { Today, useMinuteTick, type Timetable } from './Today';

type Phase = 'locating' | 'ready' | 'denied' | 'failed' | 'unsupported';

/** Coarse is plenty for a prayer time, and works indoors — see the note in Qibla.tsx. */
const GEO: PositionOptions = { enableHighAccuracy: false, timeout: 12_000, maximumAge: 10 * 60_000 };

let visit: { lat: number; lon: number; place: string } | null = null;

export function NearMe({
  secure,
  masjidCalc,
  masjidCalculation,
  language,
  hourCycle,
  onFix,
}: {
  secure: boolean;
  /** Told the position once it is known — compared with the masjid's on the phone (App.tsx). */
  onFix?: (lat: number, lon: number) => void;
  /** How Display calculates the masjid's times — what "Follow the masjid" means. */
  masjidCalculation: MasjidCalculation | null | undefined;
  /** The method the admin chose in Companion, for a Display too old to say. */
  masjidCalc: Calc | undefined;
  language: string;
  hourCycle: '12' | '24';
}): JSX.Element {
  const [here, setHere] = useState(visit);
  const [phase, setPhase] = useState<Phase>(visit ? 'ready' : 'locating');
  const { calcMethod, calcAsr } = usePrefs();
  const now = useMinuteTick();

  const locate = useCallback(() => {
    if (!secure || typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setPhase('unsupported');
      return;
    }
    setPhase('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lon } = pos.coords;
        visit = { lat, lon, place: '' };
        setHere(visit);
        setPhase('ready');
        onFix?.(lat, lon);
        // The name is a nicety: the times are already on screen, and a failure leaves "Your location".
        void api.get<{ name: string; country: string }>(`/api/public/place?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}`).then((r) => {
          if (!r.ok || !r.data.name || !visit) return;
          visit = { ...visit, place: r.data.country ? `${r.data.name}, ${r.data.country}` : r.data.name };
          setHere(visit);
        });
      },
      (err) => setPhase(err.code === err.PERMISSION_DENIED ? 'denied' : 'failed'),
      GEO,
    );
  }, [secure, onFix]);

  // Asked on open — this tab IS the location. Not again in the same visit.
  useEffect(() => {
    if (!visit) locate();
  }, [locate]);

  // The phone's own zone: the phone is where the position is.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const today = todayInZone(now, zone);

  const data = useMemo<Timetable | null>(() => {
    if (!here) return null;
    return {
      configured: true,
      at: Date.now(),
      stale: false,
      masjid: { name: here.place || 'Your location', timezone: zone, language, hourCycle },
      days: calcDays(
        here.lat,
        here.lon,
        zone,
        today,
        paramsFor({ method: calcMethod, asr: calcAsr }, masjidCalculation, masjidCalc ?? DEFAULT_CALC),
        language,
      ),
    };
  }, [here, zone, today, calcMethod, calcAsr, masjidCalculation, masjidCalc, language, hourCycle]);

  if (phase === 'ready' && data) {
    return (
      <Today
        data={data}
        calculated
        top={
          <div className="nearme">
            <p className="nearme__place">
              <MapPin size={15} aria-hidden="true" />
              {here?.place || 'Your location'}
            </p>
            <p className="nearme__how">
              <a
                href={withBase('/masjid')}
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/masjid');
                }}
              >
                Your masjid&rsquo;s times
              </a>
            </p>
          </div>
        }
      />
    );
  }

  return (
    <main className="settings">
      <h1 className="settings__title">Near me</h1>

      {phase === 'locating' && (
        <section className="set-card">
          <p className="set-lead">
            <span className="spinner" /> Finding where you are&hellip;
          </p>
        </section>
      )}

      {phase === 'unsupported' && (
        <section className="set-card">
          <p className="set-lead">
            This browser can&rsquo;t work out where you are. Opening the app in Chrome or Safari usually does it &mdash;
            or see your masjid&rsquo;s own times on the My Masjid tab.
          </p>
          <button className="btn" onClick={() => navigate('/masjid')}>
            Masjid times
          </button>
        </section>
      )}

      {phase === 'denied' && (
        <section className="set-card">
          <h2 className="set-title">
            <TriangleAlert size={16} aria-hidden="true" />
            Location is turned off for this app
          </h2>
          <p className="set-lead">
            That&rsquo;s fine &mdash; your masjid&rsquo;s own times are on the My Masjid tab. To see times for wherever you
            are, allow location for this site in your browser&rsquo;s settings and try again.
          </p>
          <div className="card-actions">
            <button className="btn btn--primary" onClick={() => navigate('/masjid')}>
              Masjid times
            </button>
            <button className="btn" onClick={locate}>
              <RotateCcw size={15} aria-hidden="true" />
              Try again
            </button>
          </div>
        </section>
      )}

      {phase === 'failed' && (
        <section className="set-card">
          <h2 className="set-title">
            <TriangleAlert size={16} aria-hidden="true" />
            Couldn&rsquo;t place you
          </h2>
          <p className="set-lead">
            Your phone couldn&rsquo;t work out where it is. That happens indoors &mdash; stepping outside for a moment is
            usually enough.
          </p>
          <button className="btn" onClick={locate}>
            <LocateFixed size={15} aria-hidden="true" />
            Try again
          </button>
        </section>
      )}
    </main>
  );
}
