// Reading a session’s context window from agy’s ACP server (#2041): what the lookup accepts, what it leaves unknown,
// and how it stops the process. The turn’s side, the lookup off the turn, is in agy-context-turn.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agyContextLookup } from '../server/adapters/agy-context.mjs';
import { acpSpawn, loads, model, sessionId, usage } from './agy-context-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

/** One lookup on the fake ACP server, with what it was asked and how it was spawned. */
async function lookup(acp, { extra = {}, ...opts } = {}) {
  const seen = [];
  const requests = [];
  const spawnImpl = acpSpawn(
    (child, request) => {
      requests.push(request);
      return acp(child, request);
    },
    extra,
    seen,
  );
  const found = await agyContextLookup('agy', { cwd: tempDir('pb-agy-context-'), env: {}, sessionId, model, spawnImpl, ...opts });
  return { found, requests, seen };
}

test('#2041 a loaded Neon session reports its usage and window without a prompt', async () => {
  const { found, requests } = await lookup(loads());
  assert.deepEqual(found, { used: usage.used, size: usage.size });
  assert.deepEqual(
    requests.map((r) => r.method),
    ['initialize', 'session/load'],
  );
  assert.equal(requests[1].params.sessionId, sessionId);
  assert.deepEqual(requests[1].params.mcpServers, []);
});

/** Each of these answers is one the lookup can’t attribute to the session and model, so the window stays unknown. */
const unattributable = {
  'another session': (child, request) => {
    if (request.method !== 'session/load') return loads()(child, request);
    child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'unrelated', update: usage } })}\n`);
    child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { sessionId, models: { currentModelId: model } } })}\n`);
  },
  'another model family': loads({ loaded: 'gemini-4-argon-high' }),
  'a failed load': loads({ error: true }),
  'an invalid size': loads({ size: 0 }),
  'a negative count': loads({ used: -1 }),
  'a different load response session': loads({ loadedSession: 'unrelated' }),
};
for (const [name, acp] of Object.entries(unattributable)) {
  test(`#2041 an update from ${name} leaves the context unknown`, async () => {
    const { found, requests } = await lookup(acp);
    assert.equal(requests.at(-1)?.method, 'session/load');
    assert.equal(found, null);
  });
}

test('#2041 a request from ACP, with an id, isn’t read as the session’s usage', async () => {
  const request = { jsonrpc: '2.0', id: 7, method: 'session/update', params: { sessionId, update: { ...usage, size: 2_000_000 } } };
  const acp = loads();
  const { found } = await lookup((child, r) => {
    if (r.method !== 'session/load') return acp(child, r);
    // The session’s own usage, then a request carrying another size, then the load response.
    const update = { jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: usage } };
    child.stdout.write(`${JSON.stringify(update)}\n${JSON.stringify(request)}\n`);
    child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: r.id, result: { sessionId, models: { currentModelId: model } } })}\n`);
  });
  assert.equal(found?.size, usage.size);
});

test('#2041 a replay past 8 MiB ends the lookup with the context unknown', async () => {
  const replay = `${'x'.repeat(8 * 1024 * 1024 + 1)}\n`;
  const { found, seen } = await lookup(loads({ before: [replay] }));
  assert.equal(found, null);
  assert.equal(seen.length, 1);
});

test('#2041 a stalled lookup is stopped and returns no context', async () => {
  let stopped = false;
  const { found } = await lookup(() => {}, {
    timeoutMs: 10,
    extra: {
      kill() {
        stopped = true;
        setImmediate(() => this.emit('close', null));
      },
    },
  });
  assert.equal(found, null);
  assert.equal(stopped, true);
});

test('#2041 the lookup runs in its own process group, and stopping it signals the group', async () => {
  const signals = [];
  let gone = false;
  /** @type {any} */
  let child = null;
  const kill = (pid, signal) => {
    signals.push([pid, signal]);
    if (signal === 0 && gone) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
    if (signal !== 0) {
      gone = true;
      setImmediate(() => {
        child.emit('exit', null, signal);
        child.emit('close', null, signal);
      });
    }
    return true;
  };
  const { found, seen } = await lookup(
    (c) => {
      child = c;
    },
    { timeoutMs: 10, kill, extra: { pid: 4242, kill: () => assert.fail('the lookup signals its group, not only agy') } },
  );
  assert.equal(found, null);
  assert.equal(seen[0].opts.detached, true);
  assert.deepEqual(signals[0], [-4242, 'SIGINT']);
});

test('#2041 the lookup returns only once the process has exited, so the session is free', async () => {
  let exited = false;
  const { found } = await lookup(loads(), {
    extra: {
      kill() {
        setImmediate(() => {
          exited = true;
          this.emit('exit', null, 'SIGINT');
        });
      },
    },
  });
  assert.equal(exited, true);
  assert.equal(found?.size, usage.size);
});
