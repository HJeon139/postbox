// #2022, on a real socket, with every time scaled down: Postbox’s server has no whole-request limit, so a steady upload
// that takes longer than any fixed limit arrives whole, while a client that drips its headers, or stalls its upload or
// its JSON body, is still cut off. These are the integrator’s three probe cases on PR #2060, through Postbox’s own
// server, upload route and JSON reader, plus a JSON body sent slowly.

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect } from 'node:net';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Blobs } from '../../server/blobs.mjs';
import { closeServer, httpServer } from '../../server/http-server.mjs';
import { readJson } from '../../server/request-body.mjs';
import { upload } from '../../server/upload.mjs';
import { tempDir } from '../temp-dirs.mjs';

/** Headers have 1 s, checked every 100 ms; an upload moves on by 1 KB every 500 ms; a JSON body has 1 s. */
const HEADERS_MS = 1000;
const PROGRESS = { ms: 500, minBytes: 1024 };
const BODY_MS = 1000;

/**
 * Postbox’s server, with the times above, on a free loopback port: /upload is the upload route, /json the reader, and
 * /refuse answers 403 at once without reading its body, as the token check and a 404 do, and /stream answers at once
 * and never ends, as the event stream does.
 */
async function serverOf(t) {
  const blobs = new Blobs(tempDir('pb-deadlines-'));
  const roomy = async () => ({ bsize: 1, bavail: 10 * 1024 ** 3 });
  const s = httpServer(
    async (req, res) => {
      if (req.url === '/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(': open\n\n');
        return;
      }
      if (req.url === '/refuse') {
        res.writeHead(403);
        res.end('refused');
        return;
      }
      try {
        const out = req.url === '/upload' ? await upload(req, { blobs, store: { emit: () => {} }, statfs: roomy }) : await readJson(req, { ms: BODY_MS });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(out));
      } catch (e) {
        if (!res.headersSent && !res.destroyed) {
          res.writeHead(/** @type {any} */ (e).status ?? 500);
          res.end();
        }
      }
    },
    { headersTimeoutMs: HEADERS_MS, checkIntervalMs: 100, progress: PROGRESS },
  );
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  t.after(() => s.listening && closeServer(s));
  return { s, port: /** @type {import('node:net').AddressInfo} */ (s.address()).port };
}

/** The port alone of such a server. */
const server = async (t) => (await serverOf(t)).port;

/**
 * A raw connection that sends `steps` (text, then a pause in ms) and resolves with what came back, when it closed,
 * and how long that took. It stops sending once the server closes it. After its last step it ends its side, unless
 * `hangUp` is false: then it waits for the server to answer and close, as a browser does. Node’s server drops a
 * request whose client ends its side before the answer is sent, so a client that hangs up after a fixed pause loses
 * the answer whenever storing the body takes longer than that pause, as a slow disk’s sync can.
 */
function client(port, steps, { hangUp = true } = {}) {
  return new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    const began = Date.now();
    let answer = '';
    let closed = false;
    socket.on('data', (d) => {
      answer += d.toString();
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      closed = true;
      resolve({ answer, ms: Date.now() - began });
    });
    const send = async () => {
      for (const [text, pause] of steps) {
        if (closed) return;
        socket.write(text);
        await sleep(pause);
      }
      if (!closed && hangUp) socket.end();
    };
    // Its end is the socket’s close, which resolves the promise; a write to a closed socket is ignored.
    send().catch(() => {});
  });
}

// A server that never answers fails at the timeout, three times the upload’s own time, rather than hanging the run.
test('#2022 a steady upload that takes longer than any fixed limit arrives whole', { timeout: 10 * HEADERS_MS }, async (t) => {
  const port = await server(t);
  // 64 KB over about 3 s, 2 KB every 100 ms: three times the scaled header limit, always moving. The client waits for
  // the answer, as a browser does: on CI, storing the upload once took longer than a fixed last pause.
  const chunk = 'x'.repeat(2048);
  const head = `POST /upload HTTP/1.1\r\nHost: 127.0.0.1\r\nx-filename: slow.bin\r\ncontent-length: ${32 * 2048}\r\nconnection: close\r\n\r\n`;
  const steps = [[head, 0], ...Array.from({ length: 32 }, () => [chunk, 100])];
  const { answer, ms } = await client(port, steps, { hangUp: false });
  assert.match(answer, /^HTTP\/1\.1 200/, answer.slice(0, 80));
  assert.match(answer, /"size":65536/);
  assert.ok(ms > 3 * HEADERS_MS, `it took ${ms} ms`);
});

test('#2022 a client that drips its headers is still cut off at the header limit', async (t) => {
  const port = await server(t);
  const steps = [['POST /json HTTP/1.1\r\nHost: 127.0.0.1\r\n', 300], ...Array.from({ length: 20 }, (_, i) => [`x-drip-${i}: 1\r\n`, 300])];
  const { ms } = await client(port, steps);
  assert.ok(ms >= HEADERS_MS - 100 && ms < 3 * HEADERS_MS, `closed after ${ms} ms`);
});

test('#2022 an upload whose body stalls is cut off once a window passes without progress', async (t) => {
  const port = await server(t);
  const head = 'POST /upload HTTP/1.1\r\nHost: 127.0.0.1\r\nx-filename: stalled.bin\r\ncontent-length: 1048576\r\n\r\n';
  const { answer, ms } = await client(port, [
    [head, 0],
    ['x'.repeat(100), 10_000],
  ]);
  assert.doesNotMatch(answer, /^HTTP\/1\.1 200/, 'not stored');
  assert.ok(ms >= PROGRESS.ms - 100 && ms < 4 * PROGRESS.ms, `closed after ${ms} ms`);
});

test('#2022 an upload that drips too slowly to hold a connection is cut off too', async (t) => {
  const port = await server(t);
  const head = 'POST /upload HTTP/1.1\r\nHost: 127.0.0.1\r\nx-filename: drip.bin\r\ncontent-length: 1048576\r\n\r\n';
  // 10 bytes every 100 ms: always moving, but 50 bytes a window, under the 1 KB it must reach.
  const { answer, ms } = await client(port, [[head, 0], ...Array.from({ length: 100 }, () => ['x'.repeat(10), 100])]);
  assert.doesNotMatch(answer, /^HTTP\/1\.1 200/, 'not stored');
  assert.ok(ms < 4 * PROGRESS.ms, `closed after ${ms} ms`);
});

test('#2022 a JSON body that keeps moving but takes too long is cut off at its deadline, on a route other than the upload', async (t) => {
  const port = await server(t);
  // 64 KB at 2 KB every 100 ms: always past the progress rule, but 3.2 s against the JSON body’s 1 s.
  const head = `POST /json HTTP/1.1\r\nHost: 127.0.0.1\r\ncontent-type: application/json\r\ncontent-length: ${32 * 2048}\r\n\r\n`;
  const { answer, ms } = await client(port, [[head, 0], ...Array.from({ length: 32 }, () => [' '.repeat(2048), 100])]);
  assert.doesNotMatch(answer, /^HTTP\/1\.1 200/);
  assert.ok(ms >= BODY_MS - 100 && ms < 2.5 * BODY_MS, `closed after ${ms} ms`);
});

// The security pre-review of PR #2060: a body no route reads (a 403 before the token, a 404) was still read by Node for
// the connection’s next request, with nothing to end a drip once the whole-request limit was gone.
test('#2022 a body still dripping after a refusal that never read it is cut off, and the refusal was sent', async (t) => {
  const port = await server(t);
  const head = 'POST /refuse HTTP/1.1\r\nHost: 127.0.0.1\r\ncontent-length: 1000000\r\n\r\n';
  const { answer, ms } = await client(port, [[head, 0], ...Array.from({ length: 100 }, () => ['x'.repeat(10), 100])]);
  assert.match(answer, /^HTTP\/1\.1 403/, 'the refusal went out first');
  assert.ok(ms < 4 * PROGRESS.ms, `closed after ${ms} ms`);
});

test('#2022 a body that keeps moving after a refusal is read to its end, and the connection stays open for the next', async (t) => {
  const port = await server(t);
  // 2 KB every 100 ms for 1.6 s: across three windows, each well past the 1 KB it must reach.
  const chunk = 'x'.repeat(2048);
  const head = `POST /refuse HTTP/1.1\r\nHost: 127.0.0.1\r\ncontent-length: ${16 * 2048}\r\n\r\n`;
  const next = 'GET /refuse HTTP/1.1\r\nHost: 127.0.0.1\r\nconnection: close\r\n\r\n';
  const { answer } = await client(port, [[head, 0], ...Array.from({ length: 16 }, () => [chunk, 100]), [next, 3 * PROGRESS.ms]]);
  assert.equal(answer.match(/HTTP\/1\.1 403/g)?.length, 2, `both requests answered: ${answer.slice(0, 120)}`);
});

// Critic’s review of PR #2060: the watch started when an answer finished, and the event stream’s answer never does, so
// a body sent to it had no deadline. It starts when the request arrives now, and a bodyless request isn’t watched.
test('#2022 an ordinary bodyless event stream stays open past every window', async (t) => {
  const port = await server(t);
  const { answer, ms } = await client(port, [['GET /stream HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n', 4 * PROGRESS.ms]]);
  assert.match(answer, /^HTTP\/1\.1 200/);
  assert.ok(ms >= 4 * PROGRESS.ms, `open for ${ms} ms, until the client ended it`);
});

test('#2022 a body dripped to the event stream, which never reads it or ends its answer, is cut off', async (t) => {
  const port = await server(t);
  const head = 'POST /stream HTTP/1.1\r\nHost: 127.0.0.1\r\ncontent-length: 1000000\r\n\r\n';
  const { ms } = await client(port, [[head, 0], ...Array.from({ length: 100 }, () => ['x'.repeat(10), 100])]);
  assert.ok(ms < 4 * PROGRESS.ms, `closed after ${ms} ms`);
});

test('#2022 a small body sent whole to the event stream, which never reads it, doesn’t close the stream', async (t) => {
  const port = await server(t);
  const head = 'POST /stream HTTP/1.1\r\nHost: 127.0.0.1\r\ncontent-length: 10\r\n\r\n';
  const { answer, ms } = await client(port, [
    [head, 0],
    ['x'.repeat(10), 4 * PROGRESS.ms],
  ]);
  assert.match(answer, /^HTTP\/1\.1 200/);
  assert.ok(ms >= 4 * PROGRESS.ms, `open for ${ms} ms, until the client ended it`);
});

/** Sends an upload’s head, then what body gives of it, a piece at a time. Gives the answer’s start, or '' when it’s cut off. */
async function uploadInPieces(port, pieces, ms, total = pieces * 16 * 1024) {
  const socket = connect(port, '127.0.0.1');
  let got = '';
  socket.on('data', (d) => (got += d));
  socket.on('error', () => {});
  socket.write(`POST /upload HTTP/1.1\r\nhost: x\r\nx-filename: a.bin\r\ncontent-length: ${total}\r\n\r\n`);
  for (let i = 0; i < pieces && !socket.destroyed; i++) {
    socket.write(Buffer.alloc(16 * 1024, 1));
    await sleep(ms);
  }
  const answer = async () => {
    for (const until = Date.now() + 5000; !got && !socket.destroyed && Date.now() < until; ) await sleep(20);
    return got.split('\r\n')[0];
  };
  return { answer, socket };
}

test('#2219 a server that closes lets an upload that keeps moving finish, however long it takes, and answers it', async (t) => {
  const { port, s } = await serverOf(t);
  const sent = uploadInPieces(port, 20, 50); // a second of it
  await sleep(150);
  const closed = closeServer(s, { lookMs: 100 }).then(() => 'closed');
  const { answer, socket } = await sent;
  assert.equal(await answer(), 'HTTP/1.1 200 OK');
  socket.destroy();
  assert.equal(await Promise.race([closed, sleep(3000, 'still open')]), 'closed');
});

test('#2219 a server that closes doesn’t wait for an upload that stopped: its own progress ends it', async (t) => {
  const { port, s } = await serverOf(t);
  const { answer } = await uploadInPieces(port, 2, 10, 10_000_000);
  const closed = closeServer(s, { lookMs: 100 }).then(() => 'closed');
  assert.equal(await Promise.race([closed, sleep(6 * PROGRESS.ms, 'still open')]), 'closed');
  assert.equal(await answer(), '', 'cut off, not answered');
});
