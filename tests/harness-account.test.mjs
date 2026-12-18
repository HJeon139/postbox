// Which account a harness is signed in to, as a fingerprint (#2484; server/remote/host/harness-account.mjs), and a
// host’s daemon’s `accounts` (daemon-accounts.mjs): only a SHA-256 of what names the account leaves either.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { ACCOUNT_RE, claudeAccount, codexAccount, readAccount } from '../server/remote/host/harness-account.mjs';
import { askAccounts } from '../server/remote/hosts-accounts.mjs';
import { hello, setup } from './remote-daemon-setup.mjs';
import { carried, recorded } from './remote-daemon-signins-helpers.mjs';

/** A run’s salt, made up. */
const SALT = 'c'.repeat(64);
const CLAUDE = recorded('claude-signed-in');
const claudeSaid = JSON.parse(CLAUDE.stdout);
const CHATGPT = { account: { type: 'chatgpt', email: 'robin@example.com', workspaceName: null }, userId: 'user-1' };

/** What Codex’s app-server prints before and with its answer to `account/read`. @param {any} result */
const codexLines = (result) =>
  [
    { id: 1, result: {} },
    { method: 'account/updated', params: {} },
    { id: 2, result },
  ]
    .map((m) => `${JSON.stringify(m)}\n`)
    .join('');

/** A spawn whose children print `out` once their stdin is written, or at once with none, and record their kills. @param {Record<string, string>} outs */
function fakeSpawn(outs) {
  /** @type {any[]} */
  const calls = [];
  const spawn = (/** @type {string} */ program, /** @type {string[]} */ args, /** @type {any} */ options) => {
    const child = Object.assign(new EventEmitter(), { kills: /** @type {string[]} */ ([]), exitCode: null, signalCode: null, stdout: new PassThrough() });
    child.kill = (/** @type {string} */ sig) => {
      child.kills.push(sig);
      queueMicrotask(() => child.emit('close', null, sig));
      return true;
    };
    const out = outs[program.split('/').at(-1) ?? ''] ?? '';
    let written = '';
    if (options.stdio[0] === 'pipe')
      child.stdin = Object.assign(new EventEmitter(), {
        write: (/** @type {string} */ s) => {
          written += s;
          setImmediate(() => child.stdout.write(out));
        },
      });
    else
      setImmediate(() => {
        child.stdout.end(out);
        setImmediate(() => child.emit('close', 0, null));
      });
    calls.push({ program, args, options, child, written: () => written });
    return child;
  };
  return { spawn, calls };
}

const run = (/** @type {any} */ spawn) => ({ spawn, env: {}, cwd: '/home/user', setTimeout, clearTimeout });

test('#2484 Claude Code’s account is a fingerprint of its email and organization, and none when it’s signed out', () => {
  const fp = claudeAccount(CLAUDE.stdout, SALT);
  assert.match(fp ?? '', ACCOUNT_RE);
  assert.equal(claudeAccount(CLAUDE.stdout, SALT), fp, 'the same account reads the same');
  assert.notEqual(claudeAccount(CLAUDE.stdout, 'd'.repeat(64)), fp, 'another run’s salt gives a value that can’t be matched');
  assert.notEqual(claudeAccount(JSON.stringify({ ...claudeSaid, orgId: 'another-org' }), SALT), fp, 'another organization is another account');
  assert.equal(claudeAccount(JSON.stringify({ ...claudeSaid, orgName: 'Renamed' }), SALT), fp, 'only the email and organization id count');
  assert.equal(claudeAccount(recorded('claude-signed-out').stdout, SALT), null);
  assert.equal(claudeAccount('Unknown command: auth', SALT), null);
  assert.equal(claudeAccount(JSON.stringify({ ...claudeSaid, loggedIn: false }), SALT), null, 'signed out names no account, whatever it says');
  assert.equal(claudeAccount(JSON.stringify({ ...claudeSaid, email: '' }), SALT), null, 'no email, no account');
  assert.equal(claudeAccount(JSON.stringify({ loggedIn: true, authMethod: 'api_key' }), SALT), null, 'an API key names none');
});

test('#2484 Codex’s account is a fingerprint of its ChatGPT email and workspace; an API key names none', () => {
  const fp = codexAccount(CHATGPT, SALT);
  assert.match(fp ?? '', ACCOUNT_RE);
  assert.notEqual(codexAccount({ account: { ...CHATGPT.account, workspaceName: 'Team' } }, SALT), fp);
  assert.notEqual(codexAccount({ account: { ...CHATGPT.account, type: 'apiKey' } }, SALT), fp);
  assert.equal(codexAccount({ account: { type: 'apiKey' } }, SALT), null);
  assert.equal(codexAccount({ account: null }, SALT), null);
  assert.notEqual(fp, claudeAccount(JSON.stringify({ loggedIn: true, email: 'robin@example.com' }), SALT), 'one email on two harnesses is two accounts');
});

test('#2484 Codex is asked over its app-server’s stdin, as an argument list, and stopped once it has answered', async () => {
  const sp = fakeSpawn({ codex: codexLines(CHATGPT) });
  const fp = await readAccount('codex', '/home/user/.local/bin/codex', run(sp.spawn), SALT);
  assert.equal(fp, codexAccount(CHATGPT, SALT));
  const [call] = sp.calls;
  assert.deepEqual(call.args, ['app-server']);
  assert.equal(call.options.shell, false);
  assert.deepEqual(
    call
      .written()
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l).method),
    ['initialize', 'initialized', 'account/read'],
  );
  assert.equal(JSON.parse(call.written().trim().split('\n')[2]).params.refreshToken, false, 'its sign-in isn’t refreshed');
  assert.deepEqual(call.child.kills, ['SIGTERM']);
});

test('#2484 a read with no salt reads nothing, rather than throwing in the output’s handler', async () => {
  const sp = fakeSpawn({ codex: codexLines(CHATGPT) });
  assert.equal(await readAccount('codex', 'codex', run(sp.spawn), /** @type {any} */ (undefined)), null);
  assert.equal(sp.calls.length, 0, 'nothing ran');
});

test('#2484 a harness that doesn’t answer in time names no account', async () => {
  const sp = fakeSpawn({ codex: '' });
  /** @type {(() => void) | null} */
  let fire = null;
  const later = (/** @type {() => void} */ fn) => {
    fire = fn;
    return 1;
  };
  const fp = readAccount('codex', 'codex', { ...run(sp.spawn), setTimeout: later, clearTimeout: () => {} }, SALT);
  await new Promise((r) => setImmediate(r));
  /** @type {any} */ (fire)();
  assert.equal(await fp, null);
  assert.deepEqual(sp.calls[0].child.kills, ['SIGTERM']);
});

test('#2484 accounts: the daemon answers each harness’s fingerprint, and nothing the harness said crosses', async () => {
  const sp = fakeSpawn({ claude: CLAUDE.stdout, codex: codexLines(CHATGPT) });
  const s = setup({ spawn: sp.spawn });
  try {
    const c = await hello(s);
    const text = carried(c);
    c.send('accounts', { salt: SALT });
    const accounted = await c.msgs.next('accounted');
    assert.deepEqual(accounted.harnesses, [
      { name: 'claude-code', account: claudeAccount(CLAUDE.stdout, SALT) },
      { name: 'codex', account: codexAccount(CHATGPT, SALT) },
    ]);
    for (const raw of ['robin', 'example.com', claudeSaid.orgId, 'user-1']) assert.ok(!text().includes(raw), `“${raw}” from a harness’s output never crosses`);
    c.send('accounts', { salt: SALT });
    await c.msgs.next('accounted');
    assert.equal(sp.calls.length, 2, 'an answer is kept for ACCOUNT_KEEP_MS');
    const other = 'd'.repeat(64);
    c.send('accounts', { salt: other });
    const again = await c.msgs.next('accounted');
    assert.equal(sp.calls.length, 4, 'kept per salt: another run’s ask reads again');
    assert.equal(again.harnesses[0].account, claudeAccount(CLAUDE.stdout, other));
  } finally {
    await s.done();
  }
});

test('#2484 Postbox reads a host that refuses accounts, as a daemon from before it does, as no account known', async () => {
  const link = Object.assign(new EventEmitter(), { connected: true, sent: /** @type {any[]} */ ([]) });
  link.send = (/** @type {any} */ m) => {
    link.sent.push(m);
    queueMicrotask(() =>
      link.emit('message', { type: 'error', code: 'bad-message', message: '“accounts” isn’t a message on this channel; this daemon is older.' }),
    );
    return true;
  };
  const needs = [];
  const hosts = { link: () => link, need: (/** @type {any} */ ...a) => needs.push(a), release: (/** @type {any} */ ...a) => needs.push(a) };
  // A long wait, and a test that gives up long before it: only the refusal itself can end the ask in time.
  const gaveUp = new Promise((_, no) => setTimeout(() => no(new Error('the ask waited out its time: the refusal was missed')), 1000).unref());
  const got = await Promise.race([askAccounts(hosts, 'h1', SALT, 60_000), gaveUp]);
  assert.equal(link.sent.length, 1);
  assert.equal(got.get('claude-code'), undefined, 'not heard, rather than no account');
  assert.deepEqual(link.sent[0], { type: 'accounts', salt: SALT });
  assert.equal(needs.length, 2, 'kept connected while it waits, and let go after');
  assert.equal((await askAccounts({ link: () => ({ connected: false }) }, 'h1', SALT)).size, 0, 'a host not connected isn’t asked');
});
