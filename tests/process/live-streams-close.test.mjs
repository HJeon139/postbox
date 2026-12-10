// #2112: closing the server while an SSE /api/stream connection is open must destroy the stream and resolve close().

import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { test } from 'node:test';
import { start } from '../../server/index.mjs';
import { tempDir } from '../temp-dirs.mjs';

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = /** @type {net.AddressInfo} */ (s.address());
      s.close(() => resolve(port));
    });
  });
}

test('#2112: server close() ends open /api/stream connections and resolves promptly', async () => {
  const dir = tempDir('pb-stream-close-');
  const port = await freePort();
  const srv = await start({ port, dataDir: dir, fresh: true, demo: false, quiet: true, claudeHome: dir });
  /** @type {http.ClientRequest | undefined} */
  let clientReq;
  /** @type {Promise<string> | undefined} */
  let streamEnded;
  let closed = false;
  try {
    await new Promise((resolve, reject) => {
      clientReq = http.get(`${srv.origin}/api/stream?since=0`, (res) => {
        if (res.statusCode !== 200) return reject(new Error(`unexpected status ${res.statusCode}`));
        streamEnded = new Promise((done) => {
          res.once('close', () => done('closed'));
          res.once('end', () => done('ended'));
        });
        res.once('data', () => resolve(undefined));
      });
      clientReq.once('error', reject);
    });
    assert.equal(srv.store.liveStreams, 1);

    const closeDone = srv.close().then(() => {
      closed = true;
      return 'closed';
    });
    const outcome = await Promise.race([closeDone, new Promise((resolve) => setTimeout(() => resolve('timeout'), 1500))]);
    assert.equal(outcome, 'closed', 'server.close() must not hang on open /api/stream connections');
    const ended = await Promise.race([streamEnded, new Promise((resolve) => setTimeout(() => resolve('timeout'), 1000))]);
    assert.notEqual(ended, 'timeout', 'open /api/stream response must end when server closes');
    assert.equal(srv.store.liveStreams, 0);
  } finally {
    clientReq?.destroy();
    if (!closed) await srv.close().catch(() => {});
  }
});
