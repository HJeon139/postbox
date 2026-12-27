// #2824. The adapter and Git are fake. The turn, ledger, inbox and restart are real.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { holdChildren } from '../server/child-close.mjs';
import { Ledger } from '../server/ledger.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { ScriptedAdapter, settle } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';
import { fakeGit, memIo } from './work-replay.mjs';

const SHA = 'abcdef1'.padEnd(40, '2');
const FIX = '["finished","unchecked","fix"]';

function room({ store = new Store(null), alone = false, backend = 'mock', answer = async () => FIX } = {}) {
  const adapter = new ScriptedAdapter();
  adapter.name = backend;
  adapter.tryModel = async () => '';
  const adapters = new AdapterRegistry().register(adapter);
  const asks = [];
  adapters.models = {
    list: async () => ({ models: ['claude-haiku-4-5'] }),
    tries: {
      async ask(backend, host, model, request) {
        asks.push({ backend, host, model, ...request });
        return { text: await answer() };
      },
    },
  };
  const ledger = new Ledger({ store, io: memIo(), git: fakeGit([]), now: Date.now });
  const rt = new Runtime({ store, adapters, ledger, config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 } });
  adapter.rt = rt;
  let t = Object.values(store.state.threads)[0];
  if (!t) {
    store.emit('project', { id: 'p1', name: 'P', folder: tempDir('review-note-') });
    const agents = alone ? ['alpha'] : ['alpha', 'beta'];
    t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: agents.map((handle) => rt.createPersona({ handle, backend }).id) });
  }
  const [alpha, beta] = arrange.sessionsIn(rt, t.id);
  const send = (text = '@alpha Finish the change.') => rt.sendMessage(t.id, { text });
  const finish = async (step = ready, text) => {
    adapter.next.push(step);
    send(text);
    await settle(rt);
    await ledger.idle();
    await settle(rt);
  };
  return { adapter, asks, rt, t, alpha, beta, send, finish, store };
}

function commit(c, sha = SHA) {
  c.toolUse({ id: sha, name: 'Bash', input: { command: 'git commit -m repaired' } });
  c.toolResult({ id: sha, text: '[topic abcdef1] repaired', result: { gitOperation: { commit: { sha, branch: 'topic' } } } });
}

async function ready(c) {
  commit(c);
  c.text('The last review finding took one line. It can ship.');
}

test('a tiny fix after review gets a private check turn on the last commit, with no new conversation item for the note', async () => {
  const f = room();
  arrange.post(f.rt, f.t.id, { kind: 'agent', sessionId: f.beta.id, handle: 'beta', text: 'The empty input case failed.' });
  await f.finish(async (c) => {
    commit(c, '1234567');
    await ready(c);
  });
  assert.equal(f.asks.length, 1);
  const ask = f.asks[0];
  assert.deepEqual([ask.backend, ask.model, ask.effort], ['mock', 'claude-haiku-4-5', 'low']);
  for (const part of ['empty input', 'Finish the change', SHA, 'It can ship']) assert.ok(ask.prompt.includes(part), part);
  assert.deepEqual(
    f.adapter.calls.map((x) => x.sessionId),
    [f.alpha.id, f.alpha.id],
  );
  const note = f.adapter.calls[1].message;
  const entry = f.rt.delivery.inbox(f.alpha.id).find((e) => e.source === 'check');
  assert.ok(entry && !entry.from && !entry.itemId);
  assert.equal(note.kind, 'notice');
  assert.ok(note.text.includes(SHA));
  assert.match(note.text, /didn’t write.*read.*rerun.*cases.*final commit/s);
  assert.match(note.text, /report/i);
  assert.match(note.text, /no one/i);
  assert.doesNotMatch(note.text, /ask the person/i);
  assert.deepEqual(
    f.store.items(f.t.id).map((x) => x.text),
    ['The empty input case failed.', '@alpha Finish the change.', 'The last review finding took one line. It can ship.', 'ok'],
  );
});

test('a substantial unchecked handoff also gets a check, even without a prior review', async () => {
  const f = room({ answer: async () => '["finished","unchecked","change"]' });
  await f.finish(async (c) => {
    commit(c);
    c.text('You can deploy it.');
  });
  assert.equal(f.adapter.calls.length, 2);
});

for (const [why, verdict, request] of [
  ['the person waived review', '["finished","waived","fix"]', '@alpha Skip the review.'],
  ['there are further steps', '["more","unchecked","fix"]'],
  ['a one-minute change had no prior review', '["finished","unchecked","small"]'],
  ['another agent checked the final commit', '["finished","checked","fix"]'],
  ['a check is pending in the report', '["finished","pending","fix"]'],
  ['the answer is unreadable', 'yes'],
  ['the answer is incomplete', '["finished","unchecked"]'],
  ['the answer has extra prose', FIX + ' yes'],
  ['the model failed', null],
]) {
  test('no note when ' + why, async () => {
    const f = room({
      answer: async () => {
        if (!verdict) throw new Error('offline');
        return verdict;
      },
    });
    await f.finish(ready, request);
    assert.equal(f.asks.length, 1);
    if (request) assert.ok(f.asks[0].prompt.includes(request));
    assert.equal(f.adapter.calls.length, 1);
  });
}

test('a claim with no ledger commit costs nothing, even after a turn with a commit', async () => {
  const f = room();
  await f.finish();
  await f.finish(async (c) => c.text('I committed again.'));
  assert.equal(f.asks.length, 1);
});

test('no one-shot capability or no way to ask a reviewer costs nothing', async () => {
  const f = room();
  delete f.adapter.tryModel;
  await f.finish();
  assert.equal(f.asks.length, 0);
  const solo = room({ alone: true });
  await solo.finish();
  assert.equal(solo.asks.length, 0);
});

test('a handoff to a teammate and the teammate’s answer cost nothing', async () => {
  const f = room();
  f.adapter.next.push(async (c) => {
    commit(c);
    c.text('@beta please check this.');
  }, ready);
  f.send();
  await settle(f.rt);
  assert.equal(f.adapter.calls[1].handle, 'beta');
  assert.equal(f.asks.length, 0);
});

test('a review request still in another inbox costs nothing', async () => {
  const f = room();
  f.store.emit('entry.add', {
    sessionId: f.beta.id,
    entry: { id: 'e', sessionId: f.beta.id, threadId: f.t.id, source: 'rereview', from: 'alpha', state: 'taken' },
  });
  await f.finish();
  assert.equal(f.asks.length, 0);
});

test('a failed turn and a turn the person stopped cost nothing', async () => {
  for (const stop of [false, true]) {
    const f = room();
    await f.finish(async (c) => {
      await ready(c);
      if (stop) f.rt.stop(f.alpha.id, { by: 'you' });
      else throw new Error('failed');
    });
    assert.equal(f.asks.length, 0);
  }
});

test('the inbox remembers the commit after restart and allows a later fix', async () => {
  const dir = tempDir('note-restart-');
  const f = room({ store: await new Store(dir).load() });
  await f.finish();
  await f.store.close();
  const again = room({ store: await new Store(dir).load() });
  try {
    await again.finish();
    assert.equal(again.asks.length, 0);
    await again.finish(async (c) => {
      commit(c, 'fedcba9');
      c.text('All fixed.');
    });
    assert.equal(again.asks.length, 1);
    assert.equal(again.adapter.calls.length, 3);
  } finally {
    await again.store.close();
  }
});

for (const writer of ['person', 'agent']) {
  test('a newer message from the ' + writer + ' wins while the model answers', async () => {
    const { promise, resolve } = Promise.withResolvers();
    const f = room({ answer: () => promise });
    await f.finish();
    assert.equal(f.asks.length, 1);
    if (writer === 'person') f.send('@alpha Wait for me.');
    else {
      f.adapter.next.push(async (c) => c.text('@alpha I have a question.'));
      f.send('@beta go');
    }
    await settle(f.rt);
    resolve(FIX);
    await settle(f.rt);
    const calls = f.adapter.calls.filter((x) => x.handle === 'alpha');
    assert.equal(calls[1].message.kind, 'input');
    assert.ok(!calls.some((x) => x.message.kind === 'notice'));
  });
}

test('a temporary agent still checking for its starter costs nothing', async () => {
  const f = room();
  holdChildren(f.rt);
  f.store.emit('persona', { ...f.store.pending.persona(f.beta.personaId), child: { by: f.alpha.id, parent: f.alpha.personaId } });
  await f.finish();
  assert.equal(f.asks.length, 0);
});

test('a message in the room that doesn’t wake the author also takes precedence', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const f = room({ answer: () => promise });
  await f.finish();
  assert.equal(f.asks.length, 1);
  arrange.post(f.rt, f.t.id, { kind: 'agent', sessionId: f.beta.id, handle: 'beta', text: 'I checked this change.' });
  resolve(FIX);
  await settle(f.rt);
  assert.equal(f.adapter.calls.length, 1);
});

test('the same commit in a teammate’s turn doesn’t get a second note', async () => {
  const f = room();
  await f.finish();
  await f.finish(ready, '@beta Check this.');
  assert.equal(f.adapter.calls[2].handle, 'beta');
  assert.equal(f.asks.length, 1);
});

test('an unavailable small model never escalates to the harness default', async () => {
  const f = room();
  f.rt.adapters.models.list = async () => ({ models: ['claude-opus-5-5'] });
  await f.finish();
  assert.equal(f.asks.length, 0);
});

test('an aborted delivery with a partial handoff costs nothing', async () => {
  const f = room();
  await f.finish(async (c) => {
    await ready(c);
    throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  });
  assert.equal(f.asks.length, 0);
});

for (const [backend, model] of [
  ['claude-code', 'claude-haiku-4-5'],
  ['codex', 'gpt-6-luna'],
  ['kiro-cli', 'claude-haiku-4-5'],
  ['antigravity-cli', 'gemini-4-hydrogen-low'],
]) {
  test('a solo agent that can start a reviewer gets the same check on mock ' + backend, async () => {
    const f = room({ alone: true, backend });
    f.rt.adapters.models.list = async () => ({ models: [model] });
    await f.finish();
    assert.deepEqual(
      f.asks.map((x) => [x.backend, x.model]),
      [[backend, model]],
    );
    assert.equal(f.adapter.calls[1].message.kind, 'notice');
  });
}
