// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 OpenMasjid-Solutions

/**
 * body.ts — read a reply without waiting for ever and without holding more than we agreed to.
 *
 * `fetch` resolves when the HEADERS arrive. A timer cleared at that point leaves the body
 * unbounded in both directions: an upstream that sends its headers and then stalls holds every
 * phone waiting on the same in-flight request, and one that never stops sending fills a Pi.
 */

/**
 * The whole body, or null when it is larger than `maxBytes`.
 *
 * Throws when `signal` fires or the connection breaks. Pass the SAME signal the fetch was given,
 * so one deadline covers the headers and the body together.
 */
export async function readBody(res: Response, maxBytes: number, signal: AbortSignal): Promise<Buffer | null> {
  signal.throwIfAborted();
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  // Cancelled from here as well as through fetch's own signal, so the deadline does not depend on
  // how the runtime passes an abort on to a body that is already being read.
  const stop = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', stop, { once: true });
  try {
    // A header is a claim: refuse on it early, then count the real bytes anyway.
    if (Number(res.headers.get('content-length')) > maxBytes) {
      stop();
      return null;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        stop();
        return null;
      }
      chunks.push(value);
    }
    signal.throwIfAborted(); // a cancelled reader reports `done`, not an error
    return Buffer.concat(chunks);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/** The body as JSON, or null when it is too large or not JSON. Throws exactly as `readBody` does. */
export async function readJson(res: Response, maxBytes: number, signal: AbortSignal): Promise<unknown> {
  const body = await readBody(res, maxBytes, signal);
  if (!body) return null;
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
}
