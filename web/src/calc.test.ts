// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * Calculated times for the "Near me" tab. Not a test of the astronomy — that is the `adhan`
 * library's — but of what this app does with it: the window, the zone, the Asr rule, and the
 * far north, where a careless calculation has no Isha at all.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { METHODS, addDays, calcDays, isAsr, isMethod, paramsFor, type MasjidCalculation } from './calc';

const MAKKAH = { lat: 21.4225, lon: 39.8262 };
const mins = (hhmm: string | null) => {
  assert.ok(hhmm && /^\d\d:\d\d$/.test(hhmm), `a wall-clock time, got ${hhmm}`);
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

test('a window from yesterday, by the calendar, in the phone’s own zone', () => {
  const days = calcDays(MAKKAH.lat, MAKKAH.lon, 'Asia/Riyadh', '2026-03-01', paramsFor({ method: 'ummalqura', asr: 'standard' }, null));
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
    mins(calcDays(MAKKAH.lat, MAKKAH.lon, 'Asia/Riyadh', '2026-03-01', paramsFor({ method: 'mwl', asr }, null))[1].prayers.asr.adhan);
  assert.ok(at('hanafi') - at('standard') > 30);
});

test('the far north in midsummer still has a Fajr and an Isha', () => {
  const oslo = calcDays(59.91, 10.75, 'Europe/Oslo', '2026-06-21', paramsFor({ method: 'mwl', asr: 'standard' }, null))[1];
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
    assert.equal(calcDays(MAKKAH.lat, MAKKAH.lon, 'Asia/Riyadh', '2026-03-01', paramsFor({ method: m.id, asr: 'standard' }, null), 'en', 2).length, 2);
  }
  assert.equal(isMethod('made-up'), false);
  assert.ok(isAsr('hanafi') && isAsr('standard') && !isAsr('maliki'));
});

// Display's own numbers for Makkah (Umm al-Qura): 18.5° Fajr, Isha 90 minutes after Maghrib.
const DISPLAY_MAKKAH: MasjidCalculation = {
  fajrAngle: 18.5,
  ishaAngle: null,
  ishaMinutes: 90,
  maghribAngle: null,
  asr: 'standard',
  adhanOffsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
};
const at = (calc: MasjidCalculation | null, own: Parameters<typeof paramsFor>[0] = { method: '', asr: '' }) =>
  calcDays(MAKKAH.lat, MAKKAH.lon, 'Asia/Riyadh', '2026-03-01', paramsFor(own, calc))[1];

test('FOLLOW THE MASJID means Display’s own numbers — interval, offsets and all', () => {
  const d = at(DISPLAY_MAKKAH);
  assert.equal(mins(d.prayers.isha.adhan) - mins(d.prayers.maghrib.adhan), 90, 'a fixed interval, not an angle');
  const offset = at({ ...DISPLAY_MAKKAH, adhanOffsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 3, isha: 0 } });
  assert.equal(mins(offset.prayers.maghrib.adhan) - mins(d.prayers.maghrib.adhan), 3, 'the masjid’s minutes are added');
  assert.ok(mins(at({ ...DISPLAY_MAKKAH, asr: 'hanafi' }).prayers.asr.adhan) > mins(d.prayers.asr.adhan) + 30, 'and its Asr');
});

test('a musalli’s own choice wins, per field, and leaves the masjid’s offsets behind', () => {
  const masjid = { ...DISPLAY_MAKKAH, adhanOffsets: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 3, isha: 0 } };
  // Only Asr changed: still the masjid's method and offsets.
  const asrOnly = at(masjid, { method: '', asr: 'hanafi' });
  const followed = at(masjid);
  assert.equal(asrOnly.prayers.isha.adhan, followed.prayers.isha.adhan);
  assert.equal(asrOnly.prayers.maghrib.adhan, followed.prayers.maghrib.adhan, 'offsets kept');
  assert.notEqual(asrOnly.prayers.asr.adhan, followed.prayers.asr.adhan);
  // Their own method: that method, without the masjid's minutes on Maghrib.
  const own = at(masjid, { method: 'mwl', asr: '' });
  assert.notEqual(mins(own.prayers.isha.adhan) - mins(own.prayers.maghrib.adhan), 90);
  assert.equal(own.prayers.maghrib.adhan, at(null, { method: 'mwl', asr: '' }).prayers.maghrib.adhan);
});

test('an older Display that says nothing falls back to the admin’s method', () => {
  const fromAdmin = calcDays(MAKKAH.lat, MAKKAH.lon, 'Asia/Riyadh', '2026-03-01', paramsFor({ method: '', asr: '' }, null, { method: 'ummalqura', asr: 'standard' }))[1];
  assert.equal(mins(fromAdmin.prayers.isha.adhan) - mins(fromAdmin.prayers.maghrib.adhan), 90);
});

test('FOLLOWING DISPLAY ADDS NO HIGH-LATITUDE RULE — Leicester in March matches the wall', () => {
  // Display's engine has none (`highLatitude: 'none'`). adhan's recommended rule for 52°N moved
  // this Fajr from 04:44 to 05:10 — 26 minutes off the masjid's own screen. Values below are
  // Display 0.73.0-dev.4's engine for the same numbers, Europe/London, 2026-03-29.
  const mwl: MasjidCalculation = { ...DISPLAY_MAKKAH, fajrAngle: 18, ishaAngle: 17, ishaMinutes: null };
  const d = calcDays(52.636, -1.139, 'Europe/London', '2026-03-29', paramsFor({ method: '', asr: '' }, mwl))[1];
  assert.ok(Math.abs(mins(d.prayers.fajr.adhan) - (4 * 60 + 44)) <= 1, `fajr ${d.prayers.fajr.adhan}`);
  assert.ok(Math.abs(mins(d.prayers.isha.adhan) - (21 * 60 + 26)) <= 1, `isha ${d.prayers.isha.adhan}`);
});
