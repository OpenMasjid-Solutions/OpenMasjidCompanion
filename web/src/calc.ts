// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * calc.ts — prayer times CALCULATED for wherever the phone is, for the "Near me" tab.
 *
 * **The one place this app calculates a prayer time**, and it exists because Hasan decided it
 * should (2026-12-11). Every other time in the app — the Masjid tab, the reminders, the month
 * view of the masjid's timetable — still comes from Display and nothing else. These are kept apart
 * on purpose: a calculated time is labelled as calculated wherever it is shown, it never reaches
 * the push scheduler, and it is never mixed into the masjid's own days.
 *
 * The arithmetic is the `adhan` library (MIT). What this file adds is the shape the rest of the
 * app already reads — the same `Day` the masjid's timetable uses, with no Iqamah, because a
 * calculation knows when a prayer comes in and nothing about when anybody prays it together.
 */
import { CalculationMethod, Coordinates, HighLatitudeRule, Madhab, PrayerTimes } from 'adhan';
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
export function calcDays(lat: number, lon: number, zone: string, today: string, calc: Calc, language = 'en', span = 33): Day[] {
  const coords = new Coordinates(lat, lon);
  const params = CalculationMethod[PARAMS[calc.method]]();
  params.madhab = calc.asr === 'hanafi' ? Madhab.Hanafi : Madhab.Shafi;
  // Fajr and Isha stop existing in a northern summer; this keeps them on the clock.
  params.highLatitudeRule = HighLatitudeRule.recommended(coords);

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
