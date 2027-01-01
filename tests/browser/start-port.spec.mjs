// A port taken between picking it and binding it (#367): start() throws EADDRINUSE having closed what it opened, so
// startPostbox() can try another port, and a later start on the same data folder works.
// lint-allow-file page-errors: it opens no page: it starts and stops servers.

import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { start } from '../../server/index.mjs';
import { Hosts } from '../../server/remote/host-service.mjs';

/** The timers and sockets this process holds, by kind. */
const held = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout' || r === 'TCPServerWrap').length;

test('#367 start() on a taken port throws EADDRINUSE and leaves nothing running, and the next start works', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pb-spec-start-port-'));
  const other = createServer();
  await new Promise((ok) => other.listen(0, '127.0.0.1', ok));
  const taken = /** @type {import('node:net').AddressInfo} */ (other.address()).port;
  try {
    const before = held();
    const options = { dataDir: join(root, 'data'), fresh: true, demo: true, quiet: true, claudeHome: root };
    await expect(start({ ...options, port: taken })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(held(), 'no timer or server left from the failed start').toBeLessThanOrEqual(before);
    const app = await start({ ...options, port: 0 });
    await app.close();
  } finally {
    other.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('#367 the startup error handler is gone after a successful bind', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pb-spec-start-listener-'));
  const app = await start({ port: 0, dataDir: join(root, 'data'), fresh: true, demo: true, quiet: true, claudeHome: root });
  try {
    // listening alone can’t show it: the old handler’s close() turned the server off only after it awaited the rest.
    expect(app.server.listenerCount('error'), 'no handler of the start’s, which closes Postbox, is left').toBe(0);
    app.server.once('error', () => {});
    app.server.emit('error', Object.assign(new Error('later server error'), { code: 'EIO' }));
    expect(app.server.listening).toBe(true);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('#2723 a start that fails at the port asks for no read of this computer’s git, and one that listens asks once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pb-spec-start-git-'));
  const other = createServer();
  await new Promise((ok) => other.listen(0, '127.0.0.1', ok));
  const taken = /** @type {import('node:net').AddressInfo} */ (other.address()).port;
  const real = Hosts.prototype.checkHereGit;
  let asked = 0;
  Hosts.prototype.checkHereGit = function () {
    asked++;
    return Promise.resolve();
  };
  try {
    const options = { dataDir: join(root, 'data'), fresh: true, demo: true, quiet: true, claudeHome: root };
    await expect(start({ ...options, port: taken })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(asked, 'the failed start began no git --version').toBe(0);
    const app = await start({ ...options, port: 0 });
    try {
      expect(asked, 'read once Postbox listens, for the hosts’ cards (#2689)').toBe(1);
    } finally {
      await app.close();
    }
  } finally {
    Hosts.prototype.checkHereGit = real;
    other.close();
    await rm(root, { recursive: true, force: true });
  }
});
