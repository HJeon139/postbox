// #1924: a Codex turn lost to the network fails with a network mark (withNetwork), from Codex’s structured
// CodexErrorInfo variants (responseStreamDisconnected, responseStreamConnectionFailed, httpConnectionFailed with
// httpStatusCode: null), never from error text, so a scheduled wake it ran is retried (server/scheduled-wakes.mjs).
//
// The fixture network-disconnect.jsonl is recorded from codex-cli 0.174.0 (10 Dec 2026 UTC) against a local loopback
// SSE server on 127.0.0.1 that sent response.created and immediately reset the TCP socket (stream_max_retries=2).
// Codex emitted `error` notifications with `willRetry: true` and `codexErrorInfo: { responseStreamDisconnected:
// { httpStatusCode: null } }`, then downgraded the final `error` (`willRetry: false`) and `turn/completed`
// (`status: "failed"`) to `codexErrorInfo: "other"`.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { failureClass, isNetworkFailure } from '../server/harness-failure.mjs';
import { CODEX_ROOT, fakeAppServer } from './codex-fixture.mjs';

const RECORDED = readFileSync(new URL('fixtures/codex-app-server/network-disconnect.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));

function context() {
  return {
    persona: { handle: 'gpt', model: 'gpt-6-sol', permissionMode: 'auto' },
    project: { folder: `${CODEX_ROOT}/project` },
    handles: ['gpt'],
    state: {},
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=s1',
    text: () => {},
    activity: () => {},
    status: () => {},
    saveState: () => {},
    checkpoint: () => {},
    pathOf: () => null,
  };
}

/** Replays a recorded Codex app-server transcript, answering Postbox’s JSON-RPC requests in order. */
function replayCodex(lines) {
  return () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      pid: 99999,
      kill() {
        child.emit('close', 0, null);
      },
    });
    const send = (obj) => child.stdout.write(`${JSON.stringify(obj)}\n`);
    const notices = lines.filter((l) => l.method);
    const byId = new Map(lines.filter((l) => l.id != null).map((l) => [l.id, l.result]));
    let buf = '';
    child.stdin.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const parts = buf.split('\n');
      buf = parts.pop() ?? '';
      for (const line of parts) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') send({ id: msg.id, result: byId.get(1) });
        else if (msg.method === 'mcpServerStatus/list') send({ id: msg.id, result: { data: [] } });
        else if (msg.method === 'skills/extraRoots/set') send({ id: msg.id, result: {} });
        else if (msg.method === 'thread/start') send({ id: msg.id, result: byId.get(2) });
        else if (msg.method === 'turn/start') {
          send({ id: msg.id, result: byId.get(3) });
          setImmediate(() => {
            for (const n of notices) send(n);
          });
        }
      }
    });
    return child;
  };
}

/** Runs CodexAdapter.deliver with fakeAppServer emitting notices then turn/completed failed. */
async function codexFailsWith(error, notices = []) {
  const beforeStarted = (child, answer) => {
    answer();
    const lines = [...notices, { method: 'turn/completed', params: { threadId: 'thr_fake', turn: { id: 'turn_fake', status: 'failed', error } } }];
    setImmediate(() => {
      for (const m of lines) child.stdout.write(`${JSON.stringify(m)}\n`);
    });
  };
  const adapter = new CodexAdapter({ workRoot: CODEX_ROOT, spawnImpl: () => fakeAppServer([], { hold: true, beforeStarted }) });
  return adapter.deliver({}, { kind: 'user', text: 'Hi' }, context()).then(
    () => assert.fail('the turn should fail'),
    (e) => e,
  );
}

test('#1924 Codex: recorded mid-stream disconnect fails as a network failure', async () => {
  const adapter = new CodexAdapter({ workRoot: CODEX_ROOT, spawnImpl: replayCodex(RECORDED) });
  const err = await adapter.deliver({}, { kind: 'user', text: 'Hi' }, context()).then(
    () => assert.fail('the turn should fail'),
    (e) => e,
  );
  assert.equal(isNetworkFailure(err), true);
  assert.deepEqual(failureClass(err), { kind: 'network' });
  assert.match(err.message, /stream disconnected before completion/);
});

test('#1924 Codex: structured network CodexErrorInfo variants with null httpStatusCode mark network failure; HTTP statuses do not', async () => {
  for (const variant of ['httpConnectionFailed', 'responseStreamConnectionFailed', 'responseStreamDisconnected']) {
    const err = await codexFailsWith({ message: 'Connection failed.', codexErrorInfo: { [variant]: { httpStatusCode: null } } });
    assert.equal(isNetworkFailure(err), true, `${variant} with null status should be network failure`);
  }
  const withHttpStatus = await codexFailsWith({
    message: 'Bad gateway.',
    codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 502 } },
  });
  assert.equal(isNetworkFailure(withHttpStatus), false, 'non-null httpStatusCode is not a network loss');
});

test('#1924 Codex: a retry that recovered or ended in a non-network error is not marked as network failure', async () => {
  const retryNotice = {
    method: 'error',
    params: { error: { message: 'Reconnecting... 1/2', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } } }, willRetry: true },
  };
  // Recovered (emitted text delta), then failed with generic "other".
  const delta = { method: 'item/agentMessage/delta', params: { itemId: 'msg_1', delta: 'Working on it.' } };
  const afterProgress = await codexFailsWith({ message: 'Something else.', codexErrorInfo: 'other' }, [retryNotice, delta]);
  assert.equal(isNetworkFailure(afterProgress), false, 'progress clears earlier retry network mark');

  // Recovered by any real output, not only a text delta: an item starting or completing, or a command's output (#1924).
  // Each clears the retry's network mark, so a turn that ran tools after reconnecting isn't resent or its wake replayed.
  const realOutput = [
    { method: 'item/started', params: { item: { type: 'reasoning', id: 'rs_1' } } },
    { method: 'item/completed', params: { item: { type: 'reasoning', id: 'rs_1' } } },
    { method: 'item/commandExecution/outputDelta', params: { itemId: 'cmd_1', delta: 'ok' } },
  ];
  for (const notice of realOutput) {
    const err = await codexFailsWith({ message: 'Something else.', codexErrorInfo: 'other' }, [retryNotice, notice]);
    assert.equal(isNetworkFailure(err), false, `${notice.method} after a retry clears its network mark`);
  }

  // Ended with explicit non-network codexErrorInfo (badRequest) on turn/completed.
  const badReq = await codexFailsWith({ message: 'Invalid request.', codexErrorInfo: 'badRequest' }, [retryNotice]);
  assert.equal(isNetworkFailure(badReq), false, 'explicit non-network codexErrorInfo on turn/completed overrides retry network mark');

  // Ended with explicit non-network codexErrorInfo (badRequest) on final error notification, then generic "other" on turn/completed.
  const badReqNotice = { method: 'error', params: { error: { message: 'Invalid request.', codexErrorInfo: 'badRequest' }, willRetry: false } };
  const badReqThenOther = await codexFailsWith({ message: 'Invalid request.', codexErrorInfo: 'other' }, [retryNotice, badReqNotice]);
  assert.equal(isNetworkFailure(badReqThenOther), false, 'non-network error notification clears earlier retry network mark even if turn/completed says other');
});

test('#1924 Codex: an unknown object-shaped CodexErrorInfo with a null status is not marked as network failure', async () => {
  // Only the three variants Codex documents as transport failures count; a new variant stays undecided, not network.
  const err = await codexFailsWith({ message: 'Something new.', codexErrorInfo: { someFutureVariant: { httpStatusCode: null } } });
  assert.equal(isNetworkFailure(err), false);
});
