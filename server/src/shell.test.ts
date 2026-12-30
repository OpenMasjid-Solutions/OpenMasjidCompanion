// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** The apps in the admin panel's top bar, through the real server and a real socket. */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { COOKIE } from './auth';

const MODULES = ['./config', './fabric', './site', './cache', './server', './store', './auth', './basePath', './changelog', './rateLimit'];
const APPS = [
  { id: 'display', name: 'Display', running: true },
  { id: 'custom-notes', name: 'Notes', running: false },
];
const CLOCK = { show: true, hour24: true, timezone: 'Europe/London' };
const GOOD = { v: 1, masjidName: ' Masjid An-Noor ', timezone: 'Asia/Karachi', style: 'plain', clock: CLOCK, apps: APPS };

/** `status` 0 is a platform that drops the call. */
async function ask(status: number, body: unknown, { platformUp = true, signedIn = true, appName = '' } = {}) {
  const secrets: unknown[] = [];
  const platform = http.createServer((req, res) => {
    if (req.url === '/api/auth/session') return void res.end(JSON.stringify({ authenticated: true, username: 'admin' }));
    if (req.url !== '/api/fabric/shell') return void res.writeHead(404).end('{}');
    secrets.push(req.headers['x-openmasjid-app-secret']);
    if (!status) return void res.destroy();
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((r) => platform.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companion-shell-'));
  const saved = { ...process.env };
  delete process.env.OPENMASJID_BASE_URL;
  delete process.env.OPENMASJID_APP_SECRET;
  if (platformUp) {
    process.env.OPENMASJID_BASE_URL = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
    process.env.OPENMASJID_APP_SECRET = 'app-secret';
  }
  for (const m of MODULES) delete require.cache[require.resolve(m)];
  const { Store } = require('./store') as typeof import('./store');
  const { buildServer } = require('./server') as typeof import('./server');
  const { makeToken } = require('./auth') as typeof import('./auth');
  const store = new Store(path.join(dir, 'data'));
  if (appName) store.set('app.name', appName);
  const app = await buildServer({ store, publicDir: dir });
  try {
    const cookies: Record<string, string> = signedIn ? { [COOKIE]: makeToken(store.secret, 60_000) } : {};
    const get = () => app.inject({ method: 'GET', url: '/api/admin/shell', cookies });
    const first = await get();
    await get();
    return { code: first.statusCode, text: first.body, data: first.json<{ data?: { masjidName: string; apps: unknown; style?: string; clock?: unknown } }>().data, secrets };
  } finally {
    await app.close();
    store.close();
    await new Promise((r) => platform.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
    process.env = saved;
    for (const m of MODULES) delete require.cache[require.resolve(m)];
  }
}

test('THE TOP BAR GETS THE APPS AND THE NAME, asked for once and with our own secret', async () => {
  const r = await ask(200, GOOD);
  assert.deepEqual(r.data, { masjidName: 'Masjid An-Noor', apps: APPS, style: 'plain', clock: CLOCK });
  assert.deepEqual(r.secrets, ['app-secret'], 'the second ask came from the cache');
  assert.doesNotMatch(r.text, /app-secret|Karachi/);
});

test('NO APP LIST IS A NORMAL ANSWER: older, broken, unreachable and standalone', async () => {
  for (const [status, body] of [[404, {}], [500, {}], [0, null], [200, 'x'], [200, { ...GOOD, v: 2 }], [200, { ...GOOD, apps: [{ id: '../x', name: 'X', running: true }] }]] as const) {
    const r = await ask(status, body);
    assert.deepEqual([r.code, r.data], [200, { masjidName: '', apps: null }], JSON.stringify([status, body]));
  }
  const alone = await ask(200, GOOD, { platformUp: false });
  assert.deepEqual([alone.code, alone.data?.apps, alone.secrets], [200, null, []]);
  assert.equal((await ask(404, {}, { appName: 'Masjid Local' })).data?.masjidName, 'Masjid Local');
  assert.equal((await ask(200, { ...GOOD, masjidName: '' }, { appName: 'Masjid Local' })).data?.masjidName, '', 'OpenMasjidOS answered');
});

test('A STYLE OR A CLOCK IT CANNOT READ costs the bar nothing else, and a blank name stays blank', async () => {
  const odd = await ask(200, { ...GOOD, masjidName: ' ', style: 'neon', clock: { ...CLOCK, timezone: '</script>' } });
  assert.deepEqual(odd.data, { masjidName: '', apps: APPS });
  const { style: _s, clock: _c, ...older } = GOOD;
  assert.deepEqual((await ask(200, older)).data, { masjidName: 'Masjid An-Noor', apps: APPS });
});

test('it is for the admin only', async () => {
  const r = await ask(200, GOOD, { signedIn: false });
  assert.equal(r.code, 401);
  assert.deepEqual(r.secrets, []);
});
