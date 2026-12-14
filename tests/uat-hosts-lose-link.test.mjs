// #2294’s UAT fault and trigger: lose-link (tools/uat/hosts-lose-link.mjs) makes Postbox’s link to a host give up with
// a turn still there, then lets it connect again; woken-turn-replayed (tools/uat/triggers-lost.mjs) fires when a turn
// another agent woke was lost that way and replayed to its end. Built on tests/uat-hosts-facts.mjs’s run.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { classifyExit, retries } from '../server/remote/ssh-failures.mjs';
import { loseLink } from '../tools/uat/hosts-lose-link.mjs';
import { SCRIPTS } from '../tools/uat/hosts-ssh.mjs';
import { parseScenario } from '../tools/uat/scenario.mjs';
import { SCHEMA } from '../tools/uat/tester.mjs';
import { TRIGGERS } from '../tools/uat/triggers.mjs';
import { facts, HT, T } from './uat-hosts-facts.mjs';

const HOST = { label: 'host1', id: 'ho_1', destination: 'host-a.example.com' };

/** A host run whose steps are recorded in order: `states` are the host’s, as Postbox’s events say them. @param {any[]} states */
function hostRun(states) {
  /** @type {string[]} */
  const did = [];
  const hr = {
    hostStates: () => states,
    placement: {},
    api: async () => ({ state: { hostStatus: { ho_1: { state: 'connected' } } } }),
    kit: { ev: async (/** @type {string} */ expr) => void did.push(/hosts\/ho_1\/retry/.test(expr) ? 'reconnect' : expr) },
  };
  const run = async (/** @type {string} */ _dest, /** @type {string} */ script) => {
    did.push(Object.entries(SCRIPTS).find(([, s]) => s === script)?.[0] ?? script);
    return { code: 0, stdout: '', stderr: '' };
  };
  const cut = () => {
    did.push('cut');
    return ['4100 ssh host-a.example.com'];
  };
  let at = 1000;
  return { hr: /** @type {any} */ (hr), did, run: /** @type {any} */ (run), cut, now: () => at, wait: async (/** @type {number} */ ms) => void (at += ms) };
}

test('#2294 lose-link turns off the launcher, cuts the ssh, waits for the link to give up, then puts it back and reconnects', async () => {
  const { hr, did, ...o } = hostRun([{ id: 'ho_1', at: 1500, state: 'failed' }]);
  const r = await loseLink(hr, HOST, o);
  assert.deepEqual(did, ['launcherOff', 'cut', 'launcherOn', 'reconnect']);
  assert.deepEqual([r.gaveUp, r.recovered, r.killed.length], [true, true, 1]);
});

test('#2294 a launcher that can’t be run is a failure Postbox doesn’t retry, unlike a killed ssh, so the link gives up', () => {
  const kind = (/** @type {any} */ end) => classifyExit({ destination: 'h', stderr: '', code: null, signal: null, ...end }).kind;
  assert.deepEqual([kind({ code: 126 }), retries(kind({ code: 126 }))], ['could-not-start', false]);
  assert.equal(retries(kind({ signal: 'SIGKILL' })), true);
});

test('#2294 lose-link puts the launcher back when there was no ssh to cut, or cutting it failed', async () => {
  const none = hostRun([]);
  const r = await loseLink(none.hr, HOST, { ...none, cut: () => [] });
  assert.deepEqual([none.did, r.recovered], [['launcherOff', 'launcherOn'], null]);
  const broke = hostRun([]);
  const cut = () => {
    throw new Error('no ps');
  };
  await assert.rejects(loseLink(broke.hr, HOST, { ...broke, cut }), /no ps/);
  assert.deepEqual(broke.did, ['launcherOff', 'launcherOn']);
});

test('#2294 lose-link is refused on a host that had Postbox before the run', async () => {
  const { hr, did, ...o } = hostRun([]);
  await assert.rejects(loseLink(hr, /** @type {any} */ ({ ...HOST, replaceInstall: true }), o), /lose-link is refused on host1/);
  assert.deepEqual(did, []);
});

/** @researcher’s turn on host1, woken by @developer, lost at 5000 and replayed as tu_r2. @param {{ woke?: any, states?: string[], fault?: string }} [o] */
function replayed({ woke = { by: 'developer' }, states = ['running', 'lost', 'running', 'done'], fault = 'lose-link' } = {}) {
  const f = facts();
  f.hosts.faults = [/** @type {any} */ ({ fault, label: 'host1', at: 4000, states: [], recovered: true })];
  f.events = /** @type {any} */ (
    states.map((state, i) => ({
      seq: i + 10,
      type: 'session',
      data: { id: 's1', updatedAt: 3500 + i * 1000, remoteTurn: { hostId: 'ho_1', turn: HT.r1, rtTurn: i < 2 ? T.r1 : 'tu_r2', state } },
    }))
  );
  f.state.items.t1.push(
    /** @type {any} */ ({ id: 'i9', kind: 'agent', handle: 'researcher', sessionId: 's1', turnId: 'tu_r2', status: 'done', at: 7000, woke }),
  );
  return f;
}

test('#2294 woken-turn-replayed fires for a woken turn lost with the link and replayed to its end, and for no other', () => {
  const { run, recorded } = TRIGGERS['woken-turn-replayed'];
  assert.equal(recorded(replayed()), true);
  const [hit, ...more] = run(replayed());
  assert.deepEqual([hit.at, more], [7000, []]);
  assert.match(hit.evidence, /^host1: @researcher’s turn, woken by @developer, was lost/);
  assert.deepEqual(run(replayed({ woke: null })), [], 'a turn the person started');
  assert.deepEqual(run(replayed({ states: ['running', 'running', 'running', 'done'] })), [], 'never lost');
  assert.deepEqual(run(replayed({ states: ['running', 'lost'] })).length, 0, 'never replayed');
  assert.deepEqual(run(replayed({ fault: 'kill-ssh' })), [], 'another fault');
});

test('#2294 the tester can ask for lose-link, and remotehosts’ phase 3 plays it on a turn another agent woke', () => {
  const faults = JSON.stringify(SCHEMA).match(/"enum":\["kill-ssh"[^\]]*\]/g) ?? [];
  assert.ok(faults.length >= 2 && faults.every((f) => f.includes('"lose-link"')), faults.join(' '));
  const scenario = parseScenario(readFileSync(new URL('uat/e2e/scenarios/remotehosts.md', import.meta.url), 'utf8'));
  const phase = scenario.phases.find((p) => p.title.includes('Breaking the connection'));
  assert.ok(phase?.triggers.includes('woken-turn-replayed'));
  assert.match(phase.text, /fault lose-link, target host1/);
});
