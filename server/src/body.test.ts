// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * A reply that starts and then stalls, or never stops.
 *
 * `fetch` hands back a response as soon as the headers arrive, so a deadline cleared there covers
 * nothing that follows. Every phone opening the app waits on the same in-flight timetable request,
 * so one stalled body was every phone's problem. Each caller is driven against a real server that
 * does exactly that, with the real deadlines shortened rather than waited out.
 */
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readBody, readJson } from './body';
import { fetchCampaign } from './campaigns';
import { makePlaceLookup } from './place';

type Handler = (res: http.ServerResponse) => void;

async function serving(handler: Handler, fn: (url: string) => Promise<void>): Promise<void> {
  const server = http.createServer((_req, res) => handler(res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

const stalls: Handler = (res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.write('{"data":');
};
const tooBig: Handler = (res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ pad: 'x'.repeat(600 * 1024) }));
};

/** Every deadline in the app, at a twentieth of a second. */
async function hurried(fn: () => Promise<void>): Promise<void> {
  const real = AbortSignal.timeout.bind(AbortSignal);
  const m = mock.method(AbortSignal, 'timeout', () => real(50));
  try {
    await fn();
  } finally {
    m.mock.restore();
  }
}

/** The broker reads its address when it is loaded, so it is loaded afresh for each server. */
async function broker(url: string) {
  const saved = { ...process.env };
  process.env.OPENMASJID_BASE_URL = url;
  process.env.OPENMASJID_APP_SECRET = 'secret';
  const mods = ['./config', './fabric'];
  for (const m of mods) delete require.cache[require.resolve(m)];
  try {
    const fabric = require('./fabric') as typeof import('./fabric');
    return {
      call: await fabric.brokerCall('display', 'timetable', 'get', {}, (raw) => raw),
      probe: await fabric.probePlatform('omos_session=abc'),
    };
  } finally {
    process.env = saved;
    for (const m of mods) delete require.cache[require.resolve(m)];
  }
}

test('the deadline covers the body, not only the headers', async () => {
  await serving(stalls, async (url) => {
    const signal = AbortSignal.timeout(500);
    const res = await fetch(url, { signal });
    assert.equal(res.status, 200, 'the headers arrived in time');
    await assert.rejects(readBody(res, 1_000, signal));
  });
});

test('a body over the limit is refused, whether or not it admits its size', async () => {
  const signal = AbortSignal.timeout(5_000);
  assert.equal(await readBody(new Response('x'.repeat(11)), 10, signal), null, 'counted');
  assert.equal(await readBody(new Response('x', { headers: { 'content-length': '999' } }), 10, signal), null, 'declared');
  assert.equal((await readBody(new Response('x'.repeat(10)), 10, signal))?.toString(), 'x'.repeat(10), 'the limit itself is allowed');
  assert.equal((await readBody(new Response(null), 10, signal))?.length, 0);
  assert.deepEqual(await readJson(new Response('{"a":"é"}'), 100, signal), { a: 'é' });
  assert.equal(await readJson(new Response('<html>'), 100, signal), null);
});

test('A STALLED PLATFORM IS A RETRYABLE FAILURE, and is still a platform that answered', async () => {
  await serving(stalls, (url) =>
    hurried(async () => {
      const { call, probe } = await broker(url);
      assert.equal(call.ok, false);
      assert.equal(!call.ok && call.failure.retryable, true);
      // `reachable` guards /api/setup: a slow platform must not open the local password claim.
      assert.deepEqual(probe, { username: null, reachable: true });
    }),
  );
});

test('an oversized brokered reply is refused rather than held in memory', async () => {
  await serving(tooBig, async (url) => {
    const { call } = await broker(url);
    assert.equal(!call.ok && call.failure.code, 'bad_payload');
  });
});

test('a stalled appeal is reported as a timeout, and a stalled place name is no name', async () => {
  await serving(stalls, (url) =>
    hurried(async () => {
      const got = await fetchCampaign({ base: url, slug: 'ramadan' });
      assert.equal(got.problem?.kind, 'timeout');
      assert.deepEqual(await makePlaceLookup('test', `${url}/reverse`)(10, 10), { name: '', country: '' });
    }),
  );
});
