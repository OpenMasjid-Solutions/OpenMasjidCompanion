// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * The masjid's profile in OpenMasjidOS, through the real server and a real socket.
 *
 * The promise being held here is about publishing: a phone number typed into OpenMasjidOS reaches
 * nobody's phone until an admin turns that on in this app and picks it, an update changes nothing a
 * masjid already saved, and none of it is ever written to our volume.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { COOKIE } from './auth';

const MODULES = ['./config', './fabric', './site', './cache', './server', './store', './auth', './basePath', './changelog', './rateLimit'];
const PROFILE = { v: 1, name: 'Masjid An-Noor', phone: '555 0100', email: 'private@m.org', address: '1 High St', website: 'm.org', timezone: 'UTC', currency: 'usd' };

async function scenario(run: (s: Awaited<ReturnType<typeof start>>) => Promise<void>): Promise<void> {
  const s = await start();
  try {
    await run(s);
  } finally {
    await s.cleanup();
  }
}

async function start() {
  const fake = { status: 200, body: PROFILE as unknown, secrets: [] as unknown[] };
  const platform = http.createServer((req, res) => {
    let [status, body]: [number, unknown] = [404, {}];
    if (req.url === '/api/auth/session') [status, body] = [200, { authenticated: true, username: 'admin' }];
    if (req.url === '/api/fabric/masjid') {
      fake.secrets.push(req.headers['x-openmasjid-app-secret']);
      [status, body] = [fake.status, fake.body];
    }
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((r) => platform.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companion-profile-'));
  const saved = { ...process.env };
  process.env.OPENMASJID_BASE_URL = `http://127.0.0.1:${(platform.address() as AddressInfo).port}`;
  process.env.OPENMASJID_APP_SECRET = 'app-secret';
  for (const m of MODULES) delete require.cache[require.resolve(m)];
  const { Store } = require('./store') as typeof import('./store');
  const { buildServer } = require('./server') as typeof import('./server');
  const store = new Store(path.join(dir, 'data'));
  const app = await buildServer({ store, publicDir: dir });
  const signIn = await app.inject({ method: 'GET', url: '/api/session', headers: { cookie: 'omos_session=x' } });
  const cookies = { [COOKIE]: signIn.cookies.find((c) => c.name === COOKIE)!.value };

  type Contact = Record<string, string>;
  return {
    fake,
    store,
    app,
    seen: async () => (await app.inject({ method: 'GET', url: '/api/app' })).json<{ data: { contact: Contact; installName: string } }>().data,
    form: async () => (await app.inject({ method: 'GET', url: '/api/admin/contact', cookies })).json<{ data: { contact: Contact; os: { known: boolean; on: boolean; fields: string[] } } }>().data,
    save: (payload: object) => app.inject({ method: 'POST', url: '/api/admin/contact', cookies, payload }),
    volume: () => ['masjid.contact', 'masjid.contact.os'].map((k) => store.get(k) ?? '').join(' '),
    cleanup: async () => {
      await app.close();
      store.close();
      await new Promise((r) => platform.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
      process.env = saved;
      for (const m of MODULES) delete require.cache[require.resolve(m)];
    },
  };
}

test('NOTHING FROM OPENMASJIDOS IS PUBLIC UNTIL AN ADMIN SAYS SO, TWICE', () =>
  scenario(async (s) => {
    await s.form(); // the profile has arrived; that alone must publish nothing
    assert.equal((await s.seen()).contact.phone, '');
    await s.save({ useOs: true });
    assert.equal((await s.seen()).contact.phone, '', 'the switch only offers them');
    await s.save({ fromOs: ['phone', 'website'] });
    const { contact } = await s.seen();
    assert.equal(contact.phone, '555 0100');
    assert.equal(contact.website, 'https://m.org/', 'cleaned like a typed one');
    assert.equal(contact.email, '', 'the one not chosen stays private');
    assert.doesNotMatch(s.volume(), /555|m\.org/, 'the choice is stored and the value is not');
    await s.save({ useOs: false });
    assert.equal((await s.seen()).contact.phone, '');
    await s.save({ useOs: true });
    assert.equal((await s.seen()).contact.phone, '', 'and turning it back on publishes nothing by itself');
    assert.ok(s.fake.secrets.length > 0 && s.fake.secrets.every((x) => x === 'app-secret'));
  }));

test('AN UPDATE CHANGES NOTHING A MASJID ALREADY SAVED, blanks included', () =>
  scenario(async (s) => {
    s.store.setJson('masjid.contact', { phone: '020 7946 0000', instagram: 'https://instagram.com/m' });
    const before = s.store.get('masjid.contact');
    await s.form();
    const { contact } = await s.seen();
    assert.equal(contact.phone, '020 7946 0000');
    assert.equal(contact.address, '', 'left blank, so still hidden');
    assert.equal(s.store.get('masjid.contact'), before);
  }));

test('SAVING ONE DETAIL LEAVES THE OTHERS WHERE THEY COME FROM', () =>
  scenario(async (s) => {
    await s.save({ useOs: true, fromOs: ['phone', 'address'] });
    await s.save({ telegram: 't.me/m' });
    s.fake.body = { ...PROFILE, phone: '555 0199' };
    await s.form(); // asks again
    assert.equal((await s.seen()).contact.phone, '555 0199', 'it still follows OpenMasjidOS');
    await s.save({ phone: '1' });
    assert.equal((await s.seen()).contact.phone, '1');
    await s.save({ address: '' });
    assert.equal((await s.seen()).contact.address, '', 'cleared means hidden, not inherited');
    assert.deepEqual((await s.form()).os.fields, []);
  }));

test('choosing one while the switch is off neither publishes it nor loses what was typed', () =>
  scenario(async (s) => {
    await s.save({ phone: '1' });
    await s.save({ fromOs: ['phone'] });
    assert.equal((await s.seen()).contact.phone, '1');
  }));

test('AN OLDER OPENMASJIDOS, AN ERROR OR NONSENSE CHANGES NOTHING', () =>
  scenario(async (s) => {
    for (const [status, body] of [[404, {}], [500, {}], [200, { v: 2, phone: '9' }], [200, 'x']] as const) {
      Object.assign(s.fake, { status, body });
      assert.equal((await s.form()).os.known, false, String(status));
    }
    assert.equal((await s.seen()).installName, 'Masjid Companion');
    Object.assign(s.fake, { status: 200, body: PROFILE });
    await s.save({ useOs: true, fromOs: ['phone'] });
    await s.form();
    s.fake.status = 500;
    assert.equal((await s.form()).os.known, true);
    assert.equal((await s.seen()).contact.phone, '555 0100', 'the last answer is kept');
  }));

test('the name in OpenMasjidOS comes after this app’s own and Display’s', () =>
  scenario(async (s) => {
    assert.equal((await s.seen()).installName, 'Masjid An-Noor');
    const manifest = (await s.app.inject({ method: 'GET', url: '/manifest.webmanifest' })).json<{ name: string }>();
    assert.equal(manifest.name, 'Masjid An-Noor');
    s.store.set('app.name', 'Ours');
    assert.equal((await s.seen()).installName, 'Ours');
  }));
