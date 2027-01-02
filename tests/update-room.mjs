// A room with the button’s side of the server (server/update/updates.mjs), and a local server in GitHub’s place that
// gives what a test released, signed with keys made here.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after } from 'node:test';
import { Updates } from '../server/update/updates.mjs';
import { STATEMENT, signer } from './release-signing-fixture.mjs';
import { setup, sleep } from './side-threads-fixture.mjs';
import { build, pack } from './tar-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const { trust, statement } = signer();
/** @type {{ statement: string | null, files: Record<string, Buffer>, asked: string[], hold: Promise<void> | null }} */
export const github = { statement: null, files: {}, asked: [], hold: null };
const server = createServer(async (req, res) => {
  const path = req.url ?? '';
  github.asked.push(path);
  const body = path === '/statement' ? github.statement : github.files[path.slice(1)];
  if (path !== '/statement') await github.hold;
  if (body == null) res.writeHead(404).end();
  else res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
after(() => {
  server.closeAllConnections();
  server.close();
});
const host = `127.0.0.1:${/** @type {any} */ (server.address()).port}`;
export const source = {
  protocol: 'http:',
  hosts: [host],
  statement: `http://${host}/statement`,
  packageOf: (/** @type {any} */ r) => `http://${host}/${r.file}`,
};

/** GitHub has this release now. @param {string} version @param {{ format?: number, bytes?: Buffer, fields?: any }} [o] */
export function released(version, { format = 5, bytes = pack(build(version)), fields } = {}) {
  const name = `postbox-${version}-format${format}.tgz`;
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  github.statement = JSON.stringify(statement({ statement: { ...STATEMENT, subject: [{ name, digest: { sha256 } }] }, fields }));
  github.files[name] = bytes;
}

/** A room, and its updates at 5.92.0 with format 5. @param {any} [o] */
export function room(o = {}) {
  Object.assign(github, { statement: null, files: {}, asked: [], hold: null });
  const f = setup();
  const home = tempDir('pb-updates-');
  /** @type {string[]} */
  const did = [];
  const updates = new Updates({
    rt: f.rt,
    root: tempDir('pb-updates-root-'),
    builds: join(home, '.postbox-builds'),
    version: '5.92.0',
    format: 5,
    source,
    trust,
    everyMs: 5,
    startNext: async (/** @type {string} */ folder) => void did.push(`start ${folder}`),
    bye: async (/** @type {() => unknown} */ last) => {
      did.push('bye');
      await last();
    },
    ...o,
  });
  after(() => updates.stop());
  return { ...f, updates, did, builds: join(home, '.postbox-builds') };
}
export const until = async (/** @type {() => unknown} */ holds) => {
  for (const end = performance.now() + 5000; !holds(); await sleep(5)) assert.ok(performance.now() < end, 'in time');
};
