// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * The "Near me" tab's server half: the masjid's method list, and naming a place.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { CALC_METHODS, makePlaceLookup, placeFromNominatim, round2 } from './place';

test('the server accepts exactly the methods the phone can calculate', () => {
  // Two lists in two languages that must agree: the admin can only save a method web/src/calc.ts
  // knows how to compute, and the phone never offers one the server would refuse.
  const web = fs.readFileSync(path.resolve(__dirname, '..', '..', 'web', 'src', 'calc.ts'), 'utf8');
  const ids = [...web.matchAll(/\{ id: '([a-z]+)', label:/g)].map((m) => m[1]);
  assert.deepEqual(ids, [...CALC_METHODS]);
});

test('the most local name wins, and nothing usable is an empty answer', () => {
  assert.deepEqual(placeFromNominatim({ address: { city: 'Leicester', county: 'Leicestershire', country: 'United Kingdom' } }), {
    name: 'Leicester',
    country: 'United Kingdom',
  });
  assert.equal(placeFromNominatim({ address: { village: 'Thurnby', state: 'England' } }).name, 'Thurnby');
  assert.deepEqual(placeFromNominatim({ error: 'Unable to geocode' }), { name: '', country: '' });
  assert.deepEqual(placeFromNominatim('nonsense'), { name: '', country: '' });
  assert.equal(placeFromNominatim({ address: { city: 'x'.repeat(500) } }).name.length, 80, 'capped');
});

test('a position is rounded to about a kilometre before it goes anywhere', async () => {
  assert.equal(round2(52.63862), 52.64);
  assert.equal(round2(-1.13169), -1.13);

  const asked: string[] = [];
  const fake = http.createServer((req, res) => {
    asked.push(req.url ?? '');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ address: { city: 'Leicester', country: 'United Kingdom' } }));
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  try {
    const lookup = makePlaceLookup('test', `http://127.0.0.1:${(fake.address() as AddressInfo).port}/reverse`);
    assert.equal((await lookup(52.63862, -1.13169)).name, 'Leicester');
    assert.match(asked[0], /lat=52\.64&lon=-1\.13$/, 'only the rounded position is sent');
    await lookup(52.6411, -1.1302);
    assert.equal(asked.length, 1, 'a neighbour a few hundred metres away is answered from the cache');
  } finally {
    fake.close();
  }
});

test('an unreachable service is no name, never an error', async () => {
  const lookup = makePlaceLookup('test', 'http://127.0.0.1:1/reverse');
  assert.deepEqual(await lookup(10, 10), { name: '', country: '' });
});

test('A FLOOD OF PLACES IS TURNED AWAY, not queued for hours', async () => {
  const lookup = makePlaceLookup('test', 'http://127.0.0.1:1/reverse', 20);
  let asked = 0;
  // The first twenty wait their turn. Everybody after them is answered before any of those are.
  const flood = Array.from({ length: 40 }, (_, i) => lookup(i, 0).then((p) => (i < 20 ? (asked += 1) : assert.deepEqual([p.name, asked], ['', 0]))));
  await Promise.all(flood);
  assert.equal(asked, 20);
});
