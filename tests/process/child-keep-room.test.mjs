// What a temporary agent leaves that git ignores, through the runtime (#2594, server/child-close.mjs): it was told at start,
// and its parent’s result says where Postbox kept those files.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { keptOnHost, keptRoot, sweepKept } from '../../server/child-kept.mjs';
import { childSession, setup, start, until } from './child-room.mjs';

test('a child is told its ignored files aren’t committed, and its parent’s result names where they were kept', async () => {
  const r = setup();
  writeFileSync(join(r.folder, '.gitignore'), 'scratch/\n');
  /** @type {any} */
  let brief;
  r.play.child.push(async (c) => {
    brief = childSession(r).brief;
    mkdirSync(join(c.persona.folder, 'scratch'));
    writeFileSync(join(c.persona.folder, 'scratch', 'report.md'), 'the cause\n');
    c.text('Wrote the report.');
  });
  start(r, 'Find the cause and write a report');
  await r.gone();
  await until(() => r.results().length === 1, 'the result');
  assert.match(brief, /What git ignores isn’t committed/);
  assert.match(brief, /write_asset/);
  const name = r.line().handle;
  const kept = JSON.parse(r.results()[0]).text.match(/Postbox kept them in (\S+): scratch\/\./)?.[1];
  assert.ok(kept?.endsWith(`-${name}`) && kept.includes(join('children', 'kept')), r.results()[0]);
  assert.equal(readFileSync(join(kept, 'scratch', 'report.md'), 'utf8'), 'the cause\n');
  assert.doesNotMatch(r.results()[0], /It changed no files/, 'it did leave files, if not on a branch');
  r.rt.deleteThread(r.t.id);
  await until(() => !existsSync(kept), 'its kept folder to go with its conversation');
});

test('one that left nothing says it changed no files, and a start clears kept folders of conversations that are gone', async () => {
  const r = setup();
  r.play.child.push(async (c) => c.text('Nothing to change.'));
  start(r);
  await until(() => r.results().length === 1, 'the result');
  assert.match(r.results()[0], /It changed no files\./);
  const root = keptRoot(r.rt.config.workRoot);
  mkdirSync(join(root, `${r.t.id}-calm-heron`, 'scratch'), { recursive: true });
  mkdirSync(join(root, 'th_gone-brisk-otter', 'scratch'), { recursive: true });
  await sweepKept(r.store, r.rt.config.workRoot);
  assert.ok(existsSync(join(root, `${r.t.id}-calm-heron`)), 'its conversation is still here');
  assert.equal(existsSync(join(root, 'th_gone-brisk-otter')), false);
});

test('a host where one of its agents kept files is noted on the conversation, and told to remove them when it’s deleted', async () => {
  const r = setup();
  const planner = r.rt.sessions.ensure(r.t.id, Object.values(r.store.state.personas).find((/** @type {any} */ p) => p.handle === 'planner').id);
  keptOnHost(r.rt, planner, 'h1');
  keptOnHost(r.rt, planner, 'h1');
  assert.deepEqual(r.store.state.threads[r.t.id].keptOn, ['h1'], 'once');
  /** @type {any[]} */
  const asked = [];
  const link = Object.assign(new EventEmitter(), {
    connected: true,
    send: (/** @type {any} */ m) => {
      const body = typeof m === 'string' ? JSON.parse(m) : m;
      asked.push(body);
      queueMicrotask(() => link.emit('message', { type: 'placed', id: body.id }));
      return true;
    },
  });
  r.rt.remote.hosts = /** @type {any} */ ({ need() {}, release() {}, ensureWelcome: async () => ({}), link: () => link });
  r.rt.deleteThread(r.t.id);
  await until(() => asked.length, 'the host to be asked');
  assert.deepEqual([asked[0].do, asked[0].conversation], ['forget-kept', r.t.id]);
});
