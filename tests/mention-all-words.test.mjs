// Who else reads the word @all (#2261; designs/rooms-at-scale.md, “@all: every agent in the room”): a new agent’s name,
// a catch-up, the composer’s “Did you mean”, the room’s facts, Markdown, and a replayed host turn’s retry ids.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';
import { mentions } from '../server/catch-up-keep.mjs';
import { replayKeys } from '../server/mention-entries.mjs';
import { handleOf } from '../server/persona-checks.mjs';
import { renderMarkdown } from '../shared/markdown.mjs';
import { unaddressed } from '../shared/text.mjs';
import { crossed } from '../tools/uat/inbox-measures.mjs';
import { addressed } from '../tools/uat/room-delivery.mjs';
import { room, woken } from './mention-all-fixture.mjs';
import { settle } from './side-threads-fixture.mjs';

test('a new agent can’t be called all, in any case', () => {
  for (const name of ['all', '@All', 'ALL']) assert.throws(() => handleOf(name), { status: 422, message: /every agent in a room/ });
  assert.equal(handleOf('allison'), 'allison');
});

test('an agent handed an @all reads it in a catch-up as a mention of it; one that joined since doesn’t', () => {
  const item = { kind: 'user', text: '@all the plan', toAll: true, to: ['alpha'] };
  assert.deepEqual([mentions(item, 'alpha'), mentions(item, 'gamma')], [true, false]);
});

test('“critic: …” before an @all isn’t asked about: the message reaches the critic', () => {
  assert.deepEqual(unaddressed('critic: start, and @all, follow', ['critic', 'alpha']), []);
  assert.deepEqual(unaddressed('critic: start', ['critic', 'alpha']), ['critic']);
});

test('the room’s facts say what @all does, and how to write about everyone without it', () => {
  const facts = (/** @type {string[]} */ handles) => turnFacts({ persona: { handle: 'alpha' }, handles, room: [{ handle: 'beta', role: '' }], setup: false });
  assert.match(facts(['alpha', 'beta']), /@all wakes every agent here: write it only when each of them must act next, and “everyone” otherwise\./);
  assert.doesNotMatch(facts(['alpha', 'beta', 'All']), /@all wakes/, 'an agent of that name has the word');
});

test('@all is drawn as a mention, and a longer word isn’t', () => {
  assert.match(renderMarkdown('@all stop', { mentions: ['beta'] }), /<span class="mention">@all<\/span> stop/);
  assert.doesNotMatch(renderMarkdown('@allison', { mentions: ['beta'] }), /mention/);
});

test('a replayed host turn’s @all reaches no one twice, though an agent joined before the replay', () => {
  const ids = (/** @type {string[]} */ room) => {
    const turn = { remote: { current: 'h1' } };
    const all = replayKeys(turn, { named: [], all: true });
    const first = room.map(all);
    return { first, later: replayKeys(turn, { named: ['gamma'], all: false })('gamma') };
  };
  const [before, after] = [ids(['beta']), ids(['beta', 'gamma'])];
  assert.equal(after.first[0], before.first[0]);
  assert.equal(after.later, before.later, 'the turn’s later mention of the one that joined');
  assert.notEqual(after.first[1], after.later);
});

test('a host turn’s second @all has an id of its own, so it isn’t taken for the first again', () => {
  const turn = { remote: { current: 'h1' } };
  const [first, second] = [0, 1].map(() => replayKeys(turn, { named: [], all: true })('beta'));
  assert.notEqual(first, second);
});

test('an agent stored with no handle stops no message: it has no name to mention (#2094)', async () => {
  const f = room();
  f.store.emit('persona', { ...f.store.state.personas[f.b.id], id: 'pe_broken', handle: undefined });
  f.rt.sendMessage(f.t.id, { text: 'plain hello' });
  f.rt.sendMessage(f.t.id, { text: '@all hello' });
  await settle(f.rt);
  assert.deepEqual([...new Set(woken(f))].sort(), ['alpha', 'beta', 'gamma']);
});

test('the UAT checks read an @all as addressed to the agents it went to', () => {
  const said = { id: 'it_m', kind: 'agent', handle: 'alpha', at: 5, text: '@all look', toAll: true, to: ['beta'] };
  const state = { threads: { t: { members: [] } }, sessions: {}, items: { t: [said] }, personas: {} };
  assert.deepEqual(
    addressed({ threads: ['t'], state, events: [] }).map((x) => x.to),
    ['beta'],
  );
  const reply = { id: 'it_r', kind: 'agent', handle: 'beta', turnId: 'turn_1', at: 9, text: 'Done.' };
  assert.equal(crossed([said, reply], [{ handle: 'beta', started: 1 }]), 1);
});
