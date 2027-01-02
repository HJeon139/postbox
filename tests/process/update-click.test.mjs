// The whole way, with the real command, server and starter: a signed release shows in the page’s state, a click installs
// it, and the new build has what the old one did (designs/architecture/live-update.md, “How it will be proven”). Only
// where releases are and whose keys count are the test’s, written into the old build’s own constants: nothing else can.

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { STATEMENT, signer } from '../release-signing-fixture.mjs';
import { pack } from '../tar-fixture.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { freeHighPort } from './free-port.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const PARTS = ['agent-plugin', 'bin', 'app', 'server', 'shared'];
const [OLD, NEW] = ['5.1.0', '5.2.0'];
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const packageAt = (/** @type {string} */ version) => JSON.stringify({ ...JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')), version });

/** Every file of this repository’s build, as npm pack would name it. @param {(path: string, text: Buffer) => string | Buffer} [change] */
function packed(change = (_, text) => text) {
  const files = PARTS.flatMap((part) => readdirSync(join(REPO, part), { recursive: true }).map((f) => join(part, String(f)))).filter((f) =>
    statSync(join(REPO, f)).isFile(),
  );
  return pack([
    { name: 'package/package.json', body: packageAt(NEW) },
    ...files.map((f) => ({ name: `package/${f}`, body: change(f, readFileSync(join(REPO, f))) })),
  ]);
}

/** GitHub’s stand-in, with one signed release. @param {Buffer} bytes */
async function github(bytes) {
  const { trust, statement } = signer();
  const { DATA_FORMAT } = await import('../../server/store-format.mjs');
  const name = `postbox-${NEW}-format${DATA_FORMAT}.tgz`;
  const signed = statement({ statement: { ...STATEMENT, subject: [{ name, digest: { sha256: createHash('sha256').update(bytes).digest('hex') } }] } });
  const server = createServer((req, res) => void res.end(req.url === '/statement' ? JSON.stringify(signed) : bytes));
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { trust, host: `127.0.0.1:${/** @type {any} */ (server.address()).port}` };
}

/** An installed copy whose constants name the stand-in. @param {{ trust: any, host: string }} o */
function installed({ trust, host }) {
  const root = join(tempDir('pb-click-'), 'postbox');
  for (const part of PARTS) cpSync(join(REPO, part), join(root, part), { recursive: true });
  writeFileSync(join(root, 'package.json'), packageAt(OLD));
  const edit = (/** @type {string} */ file, /** @type {(text: string) => string} */ change) => {
    const was = readFileSync(join(root, file), 'utf8');
    assert.notEqual(change(was), was, file);
    writeFileSync(join(root, file), change(was));
  };
  edit('server/update/release-source.mjs', (text) =>
    text
      .replace("protocol: 'https:'", "protocol: 'http:'")
      .replace(/hosts: \[.*\]/, `hosts: ['${host}']`)
      .replace(/statement: `.*`/, `statement: 'http://${host}/statement'`)
      .replace(/packageOf: \(\{.*/, `packageOf: () => 'http://${host}/package',`)
      .replace(/export const SIGSTORE = \{[\s\S]*?\n\};/, () => {
        const key = trust.log.export({ type: 'spki', format: 'pem' });
        return `export const SIGSTORE = { authority: new X509Certificate(${JSON.stringify(trust.authority.toString())}), log: createPublicKey(${JSON.stringify(key)}) };`;
      }),
  );
  edit('server/update/updates.mjs', (text) => text.replace('const FIRST_LOOK_MS = 60_000', 'const FIRST_LOOK_MS = 100'));
  return root;
}

/** Runs the installed copy, and reads and clicks as the page does. @param {string} root */
async function running(root) {
  const home = tempDir('pb-click-home-');
  const port = await freeHighPort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [join(root, 'bin/postbox.mjs'), '--port', String(port), '--data', join(home, 'data')], {
    env: { ...process.env, HOME: home, POSTBOX_BACKENDS: 'mock' },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
    killSignal: 'SIGKILL',
  });
  after(() => void child.kill('SIGTERM')); // when a check fails
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (out += d));
  const state = () =>
    fetch(`${origin}/api/state`).then(
      (r) => /** @type {any} */ (r.json()),
      () => null,
    );
  const until = async (/** @type {(s: any) => unknown} */ holds, /** @type {string} */ what) => {
    for (const end = performance.now() + 25_000; ; await sleep(50)) {
      const s = await state();
      if (s && holds(s)) return s;
      assert.ok(performance.now() < end, `${what}\n${out}`);
    }
  };
  const write = async (/** @type {string} */ path, /** @type {any} */ body) => {
    const page = await fetch(origin, { headers: { 'sec-fetch-site': 'same-origin' } });
    const cookie = String(page.headers.get('set-cookie')).split(';')[0];
    const res = await fetch(origin + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: /** @type {any} */ (await res.json()) };
  };
  const ended = new Promise((r) => child.once('exit', r));
  const stop = async () => {
    child.kill('SIGTERM');
    return ended;
  };
  return { origin, home, child, ended, until, write, stop, out: () => out };
}

test('a click on a signed release brings the new build up on the same conversations', async () => {
  const p = await running(installed(await github(packed())));
  const offered = await p.until((s) => s.store.update, 'the release is offered');
  assert.deepEqual(offered.store.update, { state: 'offered', version: NEW, major: false, oneWay: false });
  const agent = (await p.write('/api/personas', { handle: 'keeper' })).body;
  const project = (await p.write('/api/projects', { name: 'P', folder: tempDir('pb-click-project-') })).body;
  const room = await p.write('/api/threads', { projectId: project.id, title: 'Kept', personaIds: [agent.id] });
  assert.equal(room.status, 201, JSON.stringify(room.body));
  const bare = await fetch(`${p.origin}/api/update`, { method: 'POST', body: JSON.stringify({ version: NEW }) });
  assert.equal(bare.status, 403, 'not without the page’s token');
  assert.equal((await p.write('/api/update', { version: '9.9.9' })).status, 409);
  assert.equal((await p.write('/api/update', { version: NEW })).status, 200);
  const after = await p.until((s) => s.config.build.version === NEW, 'the new build serves the page');
  assert.ok(after.state.threads[room.body.id], 'the conversation is there');
  assert.equal(after.store.update, undefined);
  assert.equal(await p.stop(), 0, p.out());
});

test('a signed release that doesn’t start leaves the old build, which says so', async () => {
  const broken = packed((path, text) => (path === 'bin/postbox.mjs' ? 'process.exit(3);' : text));
  const p = await running(installed(await github(broken)));
  await p.until((s) => s.store.update?.state === 'offered', 'the release is offered');
  await p.write('/api/update', { version: NEW });
  const s = await p.until((x) => x.store.update?.state === 'failed', 'the old build says what happened');
  assert.equal(s.config.build.version, OLD);
  const { said, again, ...shown } = s.store.update;
  assert.deepEqual(shown, { state: 'failed', version: NEW, why: 'start' }, p.out());
  assert.match(said, /exited|stopped/);
  await p.stop();
});

/** A copy whose close takes a while, as one with a job that’s slow to end does, once it closes for an update. */
async function closing() {
  const root = installed(await github(packed()));
  const bin = join(root, 'bin/postbox.mjs');
  const was = readFileSync(bin, 'utf8');
  const slow = was.replace('app.close().then(', 'new Promise((r) => setTimeout(r, 1500)).then(() => app.close()).then(');
  assert.notEqual(slow, was);
  writeFileSync(bin, slow);
  const p = await running(root);
  await p.until((s) => s.store.update?.state === 'offered', 'the release is offered');
  await p.write('/api/update', { version: NEW });
  await p.until((s) => s.store.update?.state === 'closing', 'it closes');
  return { ...p, build: Number(execFileSync('pgrep', ['-P', String(p.child.pid)], { encoding: 'utf8', timeout: 5000 }).trim()) };
}

test('a stop sent to the old build while it closes for the update stops Postbox for good', async () => {
  const p = await closing();
  process.kill(p.build, 'SIGTERM');
  assert.equal(await p.ended, 0, p.out());
  assert.ok(!p.out().includes(NEW), p.out());
});

test('an old build that’s killed while it closes for the update runs again, and says so', async () => {
  const p = await closing();
  process.kill(p.build, 'SIGKILL');
  const s = await p.until((x) => x.store.update?.state === 'failed', 'it runs again');
  assert.equal(s.config.build.version, OLD);
  assert.match(s.store.update.said, /couldn’t close/);
  await p.stop();
});
