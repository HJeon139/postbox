// #2880 race and reconnect tests: slow process listing at expiry (accepted ERROR reply vs interrupted mid-reply)
// and remote-link disconnect/reconnect pause until out.jsonl’s caught-up arrives.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { giveUpError, watchGiveUp } from '../server/adapters/agy-give-up.mjs';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { bounded, fakeCtx, GIVE_UP, INIT, RESULT, RETRY, SAY, USER, write } from './agy-give-up-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** Fake detached agy harness whose listProcesses can be held open deterministically. */
function gatedListHarness({ giveUpWaitMs = 30, listProcesses = async () => [], onSpawn, pid = 4242 }) {
  const root = tempDir('pb-agy-race-');
  /** @type {[number, string][]} */
  const signals = [];
  let alive = true;
  /** @type {any} */
  let child;
  const close = (code, signalCode = null) => {
    if (!alive || !child) return;
    alive = false;
    child.signalCode = signalCode;
    child.stdout.end();
    child.stderr.end();
    child.emit('exit', code, signalCode);
    setImmediate(() => child.emit('close', code, signalCode));
  };
  const spawnImpl = () => {
    child = Object.assign(new EventEmitter(), {
      pid,
      signalCode: null,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill(sig) {
        signals.push([pid, sig]);
        return true;
      },
    });
    setImmediate(() => onSpawn({ child, close, signals }));
    return child;
  };
  const kill = (/** @type {number} */ target, /** @type {NodeJS.Signals | 0} */ sig) => {
    if (sig === 0) {
      if (!alive) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
      return true;
    }
    signals.push([target, sig]);
    child?.emit('group-signal', target, sig);
    return true;
  };
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    settingsFile: join(root, 'settings.json'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    kill: /** @type {any} */ (kill),
    listProcesses,
    env: {},
    giveUpWaitMs,
  });
  return { adapter, signals, close };
}

test('#2880 completed reply with accepted ERROR finishes during slow ps before SIGINT: preserves ordinary success', async () => {
  /** @type {() => void} */
  let listStarted = () => {};
  /** @type {() => void} */
  let releaseList = () => {};
  const waitForList = new Promise((r) => {
    listStarted = () => r(undefined);
  });
  const listGate = new Promise((r) => {
    releaseList = () => r(undefined);
  });
  const h = gatedListHarness({
    giveUpWaitMs: 25,
    listProcesses: async () => {
      listStarted();
      await listGate;
      return [];
    },
    async onSpawn({ child, close }) {
      write(child, INIT, USER, RETRY(1), GIVE_UP(2));
      // Wait until giveUp fires and stopTurn is inside listProcesses (before SIGINT is sent).
      await waitForList;
      write(child, SAY(3, 'Recovered in time.\n'), RESULT({ status: 'ERROR', response: 'Recovered in time.\n', error: 'INTERNAL (code 500)' }));
      close(0);
      releaseList();
    },
  });
  const ctx = fakeCtx();
  await bounded(h.adapter.deliver({}, { kind: 'user', text: 'hi' }, ctx), 4000, () => {
    releaseList();
    h.close(0);
  });
  assert.equal(ctx.calls.text, 'Recovered in time.\n');
  assert.ok(
    ctx.calls.activity.some((a) => a.id === 'agy-retried' && a.state === 'done'),
    'ordinary mapper recorded agy-retried and accepted the reply',
  );
});

for (const exitCode of [1, 0]) {
  test(`#2880 partial reply interrupted by SIGINT with exit ${exitCode} and ERROR still fails the turn`, async () => {
    const h = gatedListHarness({
      giveUpWaitMs: 25,
      onSpawn({ child, close }) {
        write(child, INIT, USER, GIVE_UP(1));
        child.on('group-signal', (_target, sig) => {
          if (sig === 'SIGINT') {
            write(child, SAY(2, 'Half a reply'), RESULT({ status: 'ERROR', response: 'Half a reply', error: 'interrupted' }));
            close(exitCode);
          }
        });
      },
    });
    const err = await bounded(
      h.adapter.deliver({}, { kind: 'user', text: 'hi' }, fakeCtx()).then(
        () => null,
        (e) => e,
      ),
      4000,
      () => h.close(exitCode),
    );
    assert.ok(err, `a truncated reply stopped by SIGINT (exit ${exitCode}) must fail`);
    assert.match(err.message, /couldn’t reach the network or the model and stopped responding\. Retry/);
  });
}

test('#2880 watchGiveUp pauses while a remote child is disconnected and resumes only after out caught-up', () => {
  const conn = Object.assign(new EventEmitter(), { connected: true });
  const child = Object.assign(new EventEmitter(), { remote: true, conn });
  let fired = 0;
  /** @type {(() => void) | null} */
  let pending = null;
  const w = watchGiveUp({
    waitMs: 15_000,
    child,
    onGiveUp: () => {
      fired++;
    },
    setTimer: /** @type {any} */ (
      (fn) => {
        pending = fn;
        return { unref() {} };
      }
    ),
    clearTimer: /** @type {any} */ (
      () => {
        pending = null;
      }
    ),
  });
  // Before initial caught-up, a replayed give-up step does not arm yet.
  w.saw(GIVE_UP(1));
  assert.equal(pending, null, 'paused until initial out caught-up');

  // Continuation arrives before caught-up, clearing pending.
  w.saw(SAY(2, 'Continued'));
  child.emit('caught-up', { log: 'out', size: 100 });
  assert.equal(pending, null, 'continuation before caught-up cleared pending');

  // Now connected and caught up: give-up arms, then link drops before expiry.
  w.saw(GIVE_UP(3));
  assert.ok(pending, 'armed while connected and caught up');
  conn.connected = false;
  conn.emit('state', 'waiting');
  assert.equal(pending, null, 'disconnected link clears the armed timer');

  // Reconnects: in caught-up does not resume; out caught-up arms a fresh timer that fires on expiry.
  conn.connected = true;
  conn.emit('connected');
  child.emit('caught-up', { log: 'in', size: 10 });
  assert.equal(pending, null, 'in.jsonl caught-up does not resume');

  child.emit('caught-up', { log: 'out', size: 200 });
  assert.ok(pending, 'out caught-up arms a fresh timer for genuine hang');
  /** @type {() => void} */ (pending)();
  assert.equal(fired, 1);
  w.cancel();
  assert.equal(conn.listenerCount('state'), 0, 'listeners removed on cancel');
  assert.equal(child.listenerCount('caught-up'), 0);
});

test('#2880 agy’s “interrupted”, written as Postbox stops it, isn’t given as the reason; any other error is', () => {
  assert.equal(giveUpError({ error: 'interrupted' }), giveUpError(null));
  assert.match(giveUpError({ error: 'request failed' }), /the model: request failed$/);
});
