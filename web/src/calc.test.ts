// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * Calculated times for the "Near me" tab. Not a test of the astronomy — that is the `adhan`
 * library's — but of what this app does with it: the window, the zone, the Asr rule, and the
 * far north, where a careless calculation has no Isha at all.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { METHODS, addDays, calcDays, isAsr, isMethod } from './calc';

const MAKKAH = { lat: 21.4225, lon: 39.8262 };
const mins = (hhmm: string | null) => {
  assert.ok(hhmm && /^\d\d:\d\d$/.test(hhmm), `a wall-clock time, got ${hhmm}`);
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

test('a window from yesterday, by the calendar, in the phone’s own zone', () => {
  const days = calcDays(MAKKAH.lat, MAKKAH.lon, 'Asia/Riyadh', '2026-03-01', { method: 'ummalqura', asr: 'standard' });
  assert.equal(days.length, 33);
  assert.equal(days[0].date, '2026-02-28', 'yesterday first, so the countdown has last night');
  assert.equal(days[1].date, '2026-03-01');
  const d = days[1];
  // Makkah in early March, Umm al-Qura: Fajr about 5:20, Dhuhr about 12:30, Maghrib about 18:25.
  assert.ok(Math.abs(mins(d.prayers.fajr.adhan) - (5 * 60 + 20)) < 20, `fajr ${d.prayers.fajr.adhan}`);
  assert.ok(Math.abs(mins(d.prayers.dhuhr.adhan) - (12 * 60 + 30)) < 15, `dhuhr ${d.prayers.dhuhr.adhan}`);
  assert.ok(Math.abs(mins(d.prayers.maghrib.adhan) - (18 * 60 + 25)) < 20, `maghrib ${d.prayers.maghrib.adhan}`);
  assert.ok(mins(d.sunrise) > mins(d.prayers.fajr.adhan) && mins(d.sunrise) < mins(d.prayers.dhuhr.adhan));
  for (const p of Object.values(d.prayers)) assert.equal(p.iqamah, null, 'a calculation knows nothing about a jamāʿah');
  assert.deepEqual(d.jumuah, []);
});

test('Hanafi Asr comes later than the standard one', () => {
  const at = (asr: 'standard' | 'hanafi') =>
    mins(calcDays(MAKKAH.lat, MAKKAH.lon, 'Asia/Riyadh', '2026-03-01', { method: 'mwl', asr })[1].prayers.asr.adhan);
  assert.ok(at('hanafi') - at('standard') > 30);
});

test('the far north in midsummer still has a Fajr and an Isha', () => {
  const oslo = calcDays(59.91, 10.75, 'Europe/Oslo', '2026-06-21', { method: 'mwl', asr: 'standard' })[1];
  assert.ok(mins(oslo.prayers.fajr.adhan) < mins(oslo.sunrise));
  assert.ok(mins(oslo.prayers.isha.adhan) > mins(oslo.prayers.maghrib.adhan));
});

test('dates step by the calendar, across a month and a year', () => {
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(addDays('2026-03-29', 1), '2026-03-30', 'a DST day is still one day');
});

test('every offered method is one the calculation knows, and the guards agree', () => {
  for (const m of METHODS) {
    assert.ok(isMethod(m.id));
    assert.equal(calcDays(MAKKAH.lat, MAKKAH.lon, 'Asia/Riyadh', '2026-03-01', { method: m.id, asr: 'standard' }, 'en', 2).length, 2);
  }
  assert.equal(isMethod('made-up'), false);
  assert.ok(isAsr('hanafi') && isAsr('standard') && !isAsr('maliki'));
});
