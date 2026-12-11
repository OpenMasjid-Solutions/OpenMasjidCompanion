// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * calc.ts — prayer times CALCULATED for wherever the phone is, for the "Near me" tab.
 *
 * **The one place this app calculates a prayer time**, and it exists because Hasan decided it
 * should (2026-12-11). Every other time in the app — the My Masjid tab, the reminders, the month
 * view of the masjid's timetable — still comes from Display and nothing else. These are kept apart
 * on purpose: a calculated time is labelled as calculated wherever it is shown, it never reaches
 * the push scheduler, and it is never mixed into the masjid's own days.
 *
 * The arithmetic is the `adhan` library (MIT). What this file adds is the shape the rest of the
 * app already reads — the same `Day` the masjid's timetable uses, with no Iqamah, because a
 * calculation knows when a prayer comes in and nothing about when anybody prays it together.
 */
import { CalculationMethod, CalculationParameters, Coordinates, HighLatitudeRule, Madhab, PrayerTimes, Rounding } from 'adhan';
import type { Day } from './prayerTimes';

/**
 * The methods offered, in the order the admin and the Settings dropdown show them.
 * The ids must match `CALC_METHODS` in server/src/place.ts — server/src/place.test.ts checks.
 */
export const METHODS = [
  { id: 'mwl', label: 'Muslim World League' },
  { id: 'isna', label: 'ISNA (North America)' },
  { id: 'egypt', label: 'Egyptian General Authority' },
  { id: 'karachi', label: 'University of Islamic Sciences, Karachi' },
  { id: 'ummalqura', label: 'Umm al-Qura, Makkah' },
  { id: 'dubai', label: 'Dubai' },
  { id: 'qatar', label: 'Qatar' },
  { id: 'kuwait', label: 'Kuwait' },
  { id: 'moonsighting', label: 'Moonsighting Committee' },
  { id: 'singapore', label: 'Singapore' },
  { id: 'turkey', label: 'Diyanet (Turkey)' },
  { id: 'tehran', label: 'Tehran' },
] as const;

export type MethodId = (typeof METHODS)[number]['id'];
export type AsrRule = 'standard' | 'hanafi';
export interface Calc {
  method: MethodId;
  asr: AsrRule;
}

export const DEFAULT_CALC: Calc = { method: 'mwl', asr: 'standard' };

const PARAMS: Record<MethodId, keyof typeof CalculationMethod> = {
  mwl: 'MuslimWorldLeague',
  isna: 'NorthAmerica',
  egypt: 'Egyptian',
  karachi: 'Karachi',
  ummalqura: 'UmmAlQura',
  dubai: 'Dubai',
  qatar: 'Qatar',
  kuwait: 'Kuwait',
  moonsighting: 'MoonsightingCommittee',
  singapore: 'Singapore',
  turkey: 'Turkey',
  tehran: 'Tehran',
};

/**
 * How DISPLAY calculated the masjid's own Adhan times — `calculation` on the timetable feed
 * (work order #4, Display 0.73.0-dev.4). Resolved numbers, so a Custom method needs no table.
 */
export interface MasjidCalculation {
  fajrAngle: number;
  /** null when Isha is a fixed interval after Maghrib. */
  ishaAngle: number | null;
  ishaMinutes: number | null;
  /** null = Maghrib is sunset. */
  maghribAngle: number | null;
  asr: AsrRule;
  adhanOffsets: Record<'fajr' | 'dhuhr' | 'asr' | 'maghrib' | 'isha', number>;
}

/**
 * What this phone calculates with, in order of who has the say:
 *
 *  1. the musalli's own choice in Settings (per field — they may change only the Asr);
 *  2. **Display's own numbers**, so "Follow the masjid" is the masjid's exact reckoning: its
 *     angles or Isha interval, its Asr, and the minutes it adds to each Adhan;
 *  3. the method the admin chose in Companion — only for a Display too old to say (before 0.73).
 *
 * The masjid's offsets ride only with the masjid's method: someone who picked a different method
 * has asked for that method, not for this masjid's safety margins on top of it.
 */
/** adhan's parameters, marked when they are Display's own so `calcDays` leaves them alone. */
export type Params = CalculationParameters & { followsMasjid?: boolean };

export function paramsFor(
  own: { method: '' | MethodId; asr: '' | AsrRule },
  masjid: MasjidCalculation | null | undefined,
  fallback: Calc = DEFAULT_CALC,
): Params {
  let p: Params;
  if (!own.method && masjid) {
    // 0 is adhan's "not set" for all three; the feed guarantees an angle or an interval for Isha.
    p = new CalculationParameters(null, masjid.fajrAngle, masjid.ishaAngle ?? 0, masjid.ishaMinutes ?? 0, masjid.maghribAngle ?? 0);
    p.adjustments = { ...p.adjustments, ...masjid.adhanOffsets };
    p.highLatitudeRule = HighLatitudeRule.MiddleOfTheNight;
    p.followsMasjid = true;
  } else {
    p = CalculationMethod[PARAMS[own.method || fallback.method]]();
  }
  const asr = own.asr || masjid?.asr || fallback.asr;
  p.madhab = asr === 'hanafi' ? Madhab.Hanafi : Madhab.Shafi;
  // Display floors to the minute; dropping the seconds when formatting does the same here.
  p.rounding = Rounding.None;
  return p;
}

export const isMethod = (v: unknown): v is MethodId => METHODS.some((m) => m.id === v);
export const isAsr = (v: unknown): v is AsrRule => v === 'standard' || v === 'hanafi';
export const methodLabel = (id: MethodId): string => METHODS.find((m) => m.id === id)?.label ?? id;

/** 'YYYY-MM-DD' plus n days, by the calendar rather than by 24-hour steps (DST has 23/25-hour days). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * A window of days — yesterday to a month ahead, the same runway the masjid's timetable has — of
 * times calculated for one position, as wall-clock "HH:mm" in `zone` (the phone's own zone: the
 * phone is where the position is).
 */
export function calcDays(
  lat: number,
  lon: number,
  zone: string,
  today: string,
  params: Params,
  language = 'en',
  span = 33,
): Day[] {
  const coords = new Coordinates(lat, lon);
  // Fajr and Isha stop existing in a northern summer; this keeps them on the clock. Not when
  // following Display: it has no such rule (`highLatitude: 'none'`), and adhan's recommended one
  // moved a Leicester Fajr by 26 minutes in March. Middle-of-the-night only binds where the
  // angle never comes at all, which is also where Display's own arithmetic lands.
  if (!params.followsMasjid) params.highLatitudeRule = HighLatitudeRule.recommended(coords);

  const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const at = (d: Date): string | null => (Number.isNaN(d.getTime()) ? null : hhmm.format(d));
  const hijri = hijriFormat(language);

  const days: Day[] = [];
  for (let i = -1; i < span - 1; i++) {
    const date = addDays(today, i);
    const [y, m, d] = date.split('-').map(Number);
    const t = new PrayerTimes(coords, new Date(y, m - 1, d), params);
    const p = (x: Date) => ({ adhan: at(x), iqamah: null });
    days.push({
      date,
      hijri: { label: hijri ? hijri.format(Date.UTC(y, m - 1, d, 12)) : '' },
      sunrise: at(t.sunrise),
      prayers: { fajr: p(t.fajr), dhuhr: p(t.dhuhr), asr: p(t.asr), maghrib: p(t.maghrib), isha: p(t.isha) },
      jumuah: [],
    });
  }
  return days;
}

/** The phone's own Umm al-Qura calendar, from Intl — an estimate for a calculated page, never
 *  shown beside the masjid's own Hijri date. null where the browser has no Islamic calendar. */
function hijriFormat(language: string): Intl.DateTimeFormat | null {
  try {
    return new Intl.DateTimeFormat(`${language}-u-ca-islamic-umalqura`, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  } catch {
    return null;
  }
}
