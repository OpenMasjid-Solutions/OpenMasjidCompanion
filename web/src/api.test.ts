// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/** A sign-in that ran out has to be noticed in the one place every call passes through. */
import assert from 'node:assert/strict';
import test from 'node:test';

const win = Object.assign(new EventTarget(), { __OMOS_BASE__: '', location: { origin: 'https://x' } });
(globalThis as { window?: unknown }).window = win;
const { api, SIGNED_OUT_EVENT } = await import('./api');

async function firedBy(path: string, status: number): Promise<number> {
  let fired = 0;
  const on = () => fired++;
  win.addEventListener(SIGNED_OUT_EVENT, on);
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Please sign in.' }), { status });
  try {
    const r = await api.get(path);
    assert.deepEqual(r, { ok: false, error: 'Please sign in.' });
  } finally {
    globalThis.fetch = real;
    win.removeEventListener(SIGNED_OUT_EVENT, on);
  }
  return fired;
}

test('A 401 FROM AN ADMIN CALL SAYS THE SIGN-IN RAN OUT', async () => {
  assert.equal(await firedBy('/api/admin/status', 401), 1);
});

test('a wrong password, or any other failure, is not a sign-in running out', async () => {
  assert.equal(await firedBy('/api/login', 401), 0);
  assert.equal(await firedBy('/api/admin/status', 500), 0);
});
