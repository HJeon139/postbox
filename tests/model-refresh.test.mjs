// The lists of models stay current with no sheet opened (#2980; designs/architecture/model-tiers.md, “Keeping lists
// current”): asked again beside a process that starts, never waited on.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { cantUse } from '../server/child-model.mjs';
import { ModelLists } from '../server/model-lists.mjs';
import { cliStamp, keepListsCurrent } from '../server/model-refresh.mjs';
import { tierModel } from '../server/model-tiers.mjs';
import { agyModels, claudeModels, codexModels, kiroModels } from '../server/remote/host/harness-models.mjs';
import { setup as room, settle as turnsSettle } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
const settle = () => new Promise((r) => setImmediate(r));

/**
 * A room whose Codex, here and on host ho_1, lists what `cli` says, in a Postbox whose clock and CLI file the test moves.
 * @param {{ personas?: any[], asks?: () => Promise<string[]> }} [o]
 */
function setup({ personas = [], asks } = {}) {
  const cli = { at: 1_000_000, file: 'v1', version: '1.0.0', models: ['gpt-8-astra'], asked: /** @type {string[]} */ ([]) };
  const list = async (/** @type {string} */ where) => {
    cli.asked.push(where);
    return asks ? asks() : cli.models;
  };
  const adapter = {
    name: 'codex',
    bin: 'codex',
    capabilities: { remote: { stdin: 'held' } },
    listModels: (/** @type {any} */ onHost) => (onHost ? onHost() : list('here')),
  };
  const adapters = new AdapterRegistry().register(adapter).register({ name: 'mock', capabilities: {} });
  const now = () => cli.at;
  const lists = new ModelLists(adapters, { file: join(tempDir('pb-refresh-'), 'model-lists.json'), now, listOnHost: () => list('ho_1') });
  adapters.models = lists;
  const hosts = Object.assign(new EventEmitter(), {
    status: () => ({ state: 'connected', welcome: { harnesses: [{ name: 'codex', path: '/bin/codex', version: cli.version }] } }),
  });
  const rt = /** @type {any} */ ({ bus: new EventEmitter(), adapters, hosts, s: { personas: Object.fromEntries(personas.map((p, i) => [i, p])) } });
  const watch = () => keepListsCurrent(rt, lists, { now, stamp: async () => cli.file });
  /** A process starts for an agent. @param {string | null} [hostId] */
  const starts = async (hostId = null, backend = 'codex') => {
    rt.bus.emit('turn.started', { backend, hostId });
    await settle();
    await settle();
  };
  return { rt, cli, adapter, hosts, lists, watch, starts };
}

test('a changed CLI is asked again beside the next process that starts, and the one after runs its newer model', async () => {
  const f = setup();
  f.watch();
  await f.starts();
  assert.equal(await tierModel(f.rt, 'codex', {}, 'high'), 'gpt-8-astra');
  f.cli.file = 'v2';
  f.cli.models = ['gpt-8-astra', 'gpt-9-astra'];
  await f.starts(); // seconds after the last list, which a sheet would still use
  assert.deepEqual(f.cli.asked, ['here', 'here']);
  assert.equal(await tierModel(f.rt, 'codex', {}, 'high'), 'gpt-9-astra');
});

test('an unchanged CLI is asked at most once an hour, however many processes start', async () => {
  const f = setup();
  f.watch();
  for (let i = 0; i < 5; i++) await f.starts();
  f.cli.at += HOUR - 1;
  await f.starts();
  assert.equal(f.cli.asked.length, 1);
  f.cli.at += 1;
  await f.starts();
  assert.equal(f.cli.asked.length, 2);
});

test('a CLI that listed nothing is asked again after a minute, not at every start', async () => {
  const f = setup({ asks: async () => [] });
  f.watch();
  await f.starts();
  await f.starts();
  assert.equal(f.cli.asked.length, 1);
  f.cli.at += MIN;
  await f.starts();
  assert.equal(f.cli.asked.length, 2);
});

test('a host is asked as it connects, for the harnesses agents use there, and again once its CLI’s version changes', async () => {
  const f = setup({
    personas: [
      { backend: 'codex', remote: { hostId: 'ho_1' } },
      { backend: 'mock', remote: { hostId: 'ho_1' } },
    ],
  });
  f.watch();
  await settle();
  assert.deepEqual(f.cli.asked, [], 'not before it connects');
  for (const version of ['1.0.0', '1.0.0', '1.1.0']) {
    f.cli.version = version;
    f.hosts.emit('status', 'ho_1');
    await settle();
  }
  assert.deepEqual(f.cli.asked, ['ho_1', 'ho_1']);
  f.hosts.emit('status', 'ho_2');
  await settle();
  assert.equal(f.cli.asked.length, 2, 'no agent runs on the other');
});

test('as Postbox starts, it asks each harness an agent uses here, and no other', async () => {
  const used = setup({ personas: [{ backend: 'codex' }, { backend: 'codex' }, { backend: 'mock' }] });
  used.watch();
  await settle();
  assert.deepEqual(used.cli.asked, ['here']);
  const idle = setup({ personas: [{ backend: 'codex', retired: true }, { backend: 'mock' }] });
  idle.watch();
  await settle();
  assert.deepEqual(idle.cli.asked, []);
});

test('a turn asks its harness as it starts, and replies though the harness never answers', async () => {
  const { rt, adapter, t } = room();
  const lists = new ModelLists(rt.adapters, { file: join(tempDir('pb-refresh-'), 'model-lists.json') });
  lists.listen(rt);
  await settle();
  // Only now can it list, so the ask counted is the turn’s, not the one as Postbox starts.
  let asked = 0;
  Object.assign(adapter, {
    listModels: () => {
      asked++;
      return new Promise(() => {});
    },
  });
  adapter.next.push(async (/** @type {any} */ c) => c.text('Done.'));
  rt.sendMessage(t.id, { text: '@alpha Do it.' });
  await turnsSettle(rt);
  assert.equal(asked, 1);
  assert.ok(rt.store.pending.items(t.id).some((/** @type {any} */ item) => item.text === 'Done.'));
});

test('a pick reads the last list and never waits for a harness that hangs', async () => {
  const f = setup();
  await f.lists.list('codex');
  f.cli.at += HOUR;
  f.adapter.listModels = () => new Promise(() => {});
  assert.equal(await tierModel(f.rt, 'codex', {}, 'high'), 'gpt-8-astra');
  assert.equal(await cantUse(f.rt, 'codex', { backend: 'codex' }, 'gpt-8-astra'), null);
});

test('a named model the last list doesn’t have is refused only once the harness, asked now, doesn’t list it', async () => {
  const f = setup();
  await f.lists.list('codex');
  f.cli.at += HOUR;
  f.cli.models = ['gpt-9-astra'];
  assert.equal(await cantUse(f.rt, 'codex', { backend: 'codex' }, 'gpt-9-astra'), null);
  assert.match(String(await cantUse(f.rt, 'codex', { backend: 'codex' }, 'gpt-7-astra')), /has no model “gpt-7-astra”/);
});

test('a CLI’s stamp follows its link and changes with the file, and one that isn’t found has none', async () => {
  const { mkdirSync, symlinkSync, unlinkSync, writeFileSync } = await import('node:fs');
  const dir = tempDir('pb-stamp-');
  mkdirSync(join(dir, 'versions'));
  for (const v of ['1', '2']) writeFileSync(join(dir, 'versions', v), `cli ${v}`);
  symlinkSync(join(dir, 'versions', '1'), join(dir, 'codex'));
  const env = { PATH: `${join(dir, 'none')}:${dir}` };
  const first = await cliStamp('codex', env);
  assert.ok(first);
  assert.equal(await cliStamp('codex', env), first);
  assert.equal(await cliStamp(join(dir, 'codex'), {}), first, 'by its path too');
  unlinkSync(join(dir, 'codex'));
  symlinkSync(join(dir, 'versions', '2'), join(dir, 'codex'));
  assert.notEqual(await cliStamp('codex', env), first);
  assert.equal(await cliStamp('kiro-cli', env), null);
});

/** A CLI that never answers, and whether it was stopped. */
function silentCli() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    exitCode: null,
    signalCode: null,
    stopped: false,
    kill: () => {
      child.stopped = true;
      setImmediate(() => child.emit('close', null));
      return true;
    },
  });
  return child;
}

for (const [name, models] of Object.entries({ agyModels, claudeModels, codexModels, kiroModels }))
  test(`a listing still under way stops its CLI as Postbox closes: ${name}`, async () => {
    const child = silentCli();
    const ended = new AbortController();
    const asked = models('cli', { spawnImpl: /** @type {any} */ (() => child), signal: ended.signal });
    ended.abort();
    const listed = await Promise.race([asked, new Promise((r) => setTimeout(r, 1000, 'still waiting'))]);
    assert.deepEqual([listed, child.stopped], [[], true]);
  });

test('closing the lists stops every listing under way, and one asked after starts none', async () => {
  /** @type {AbortSignal[]} */
  const signals = [];
  const adapter = {
    name: 'codex',
    capabilities: { models: ['gpt-8-sol'] },
    listModels: (/** @type {any} */ _listed, /** @type {AbortSignal} */ signal) => {
      signals.push(signal);
      return new Promise((r) => signal.addEventListener('abort', () => r([])));
    },
  };
  const lists = new ModelLists(/** @type {any} */ ({ names: () => ['codex'], get: () => adapter, runsHere: () => true }), {
    file: join(tempDir('pb-lists-close-'), 'model-lists.json'),
  });
  const asked = lists.list('codex');
  await new Promise((r) => setImmediate(r));
  await lists.close();
  assert.equal(signals[0].aborted, true);
  assert.deepEqual(await asked, { models: ['gpt-8-sol'], fresh: false });
  assert.deepEqual(await lists.list('codex'), { models: ['gpt-8-sol'], fresh: false });
  assert.equal(signals.length, 1);
});
