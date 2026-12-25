// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * place.ts — what the "Near me" tab needs from the server (Hasan, 2026-12-11).
 *
 * That tab works out prayer times for wherever the phone is. The calculation itself happens on
 * the phone; the server holds two things for it:
 *
 *  1. **The masjid's calculation method and Asr rule.** Set once by the admin so that a musalli
 *     standing next to the masjid sees calculated times that agree with how the masjid itself
 *     reckons, rather than a different method's minutes. A musalli may override it on their own
 *     phone (Settings); this is only the default.
 *  2. **A place name for a position**, asked of OpenStreetMap's Nominatim. Relayed through us so
 *     the phone keeps talking only to its masjid, and so one cache and one rate limit stand in
 *     front of a free service for the whole congregation.
 *
 * **Privacy.** The position is rounded to two decimals (about a kilometre) before it is used for
 * anything — that is enough to name a town and not enough to name a house. It is held in memory
 * as a cache key and never logged, never written to the volume.
 */
import { z } from 'zod';
import { readJson } from './body';
import type { Store } from './store';

/** Must match `METHODS` in web/src/calc.ts — place.test.ts reads that file and checks. */
export const CALC_METHODS = [
  'mwl',
  'isna',
  'egypt',
  'karachi',
  'ummalqura',
  'dubai',
  'qatar',
  'kuwait',
  'moonsighting',
  'singapore',
  'turkey',
  'tehran',
] as const;
export const ASR_RULES = ['standard', 'hanafi'] as const;

export const CalcSchema = z.object({ method: z.enum(CALC_METHODS), asr: z.enum(ASR_RULES) });
export type Calc = z.infer<typeof CalcSchema>;

/** Until the admin chooses: the most widely used method, and the majority Asr. */
export const DEFAULT_CALC: Calc = { method: 'mwl', asr: 'standard' };

const KEY = 'calc';

export function getCalc(store: Store): Calc {
  const parsed = CalcSchema.safeParse(store.getJson<unknown>(KEY, null));
  return parsed.success ? parsed.data : { ...DEFAULT_CALC };
}

export function setCalc(store: Store, c: Calc): void {
  store.setJson(KEY, c);
}

/** About 1.1 km of latitude. Enough for a town name, not enough for an address. */
export const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * The most local name Nominatim gave, from city down to county. '' when there is nothing usable,
 * and the page then says "Your location" rather than guessing.
 */
export function placeFromNominatim(json: unknown): { name: string; country: string } {
  const a = (json && typeof json === 'object' ? (json as { address?: unknown }).address : null) as Record<string, unknown> | null;
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = a?.[k];
      if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 80);
    }
    return '';
  };
  return {
    name: pick('city', 'town', 'village', 'suburb', 'municipality', 'county', 'state'),
    country: pick('country'),
  };
}

const CACHE_MAX = 1000;
const CACHE_MS = 24 * 60 * 60_000;
/** Nominatim's usage policy: at most one request a second, from the whole application. */
const GAP_MS = 1100;
/** Beyond this the answer comes too late to be worth having, and a flood would queue for hours. */
const QUEUE_MAX = 20;

export function makePlaceLookup(userAgent: string, endpoint = 'https://nominatim.openstreetmap.org/reverse', gapMs = GAP_MS) {
  const cache = new Map<string, { at: number; place: { name: string; country: string } }>();
  let queue: Promise<unknown> = Promise.resolve();
  let last = 0;
  let waiting = 0;

  const ask = async (lat: number, lon: number): Promise<{ name: string; country: string }> => {
    const wait = last + gapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    try {
      const signal = AbortSignal.timeout(5000);
      const res = await fetch(`${endpoint}?format=jsonv2&zoom=10&accept-language=en&lat=${lat}&lon=${lon}`, {
        headers: { 'user-agent': userAgent, accept: 'application/json' },
        signal,
        redirect: 'error',
      });
      if (!res.ok) return { name: '', country: '' };
      return placeFromNominatim(await readJson(res, 64 * 1024, signal));
    } catch {
      // Never throws: no name is an ordinary answer, and the times do not depend on it.
      return { name: '', country: '' };
    }
  };

  return async (rawLat: number, rawLon: number): Promise<{ name: string; country: string }> => {
    const lat = round2(rawLat);
    const lon = round2(rawLon);
    const key = `${lat},${lon}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.place;
    // One at a time, so the gap above holds however many phones ask at once.
    if (waiting >= QUEUE_MAX) return { name: '', country: '' };
    waiting += 1;
    const run = queue.then(() => ask(lat, lon));
    queue = run.catch(() => undefined);
    const place = await run.finally(() => (waiting -= 1));
    // An empty answer is not cached: it is usually a timeout, and the next phone should retry.
    if (place.name) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
      cache.set(key, { at: Date.now(), place });
    }
    return place;
  };
}
