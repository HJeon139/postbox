// A host staged with an older Postbox and its consent off (#732): the runner turns the consent off through the page for
// the phase that names turn-install-resumed, and the trigger reads, from what the run recorded, one install from a
// reply that failed as not installed, followed by a turn there that finished.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { keepUpdated } from '../tools/uat/driver-hosts.mjs';
import { hostMode } from '../tools/uat/hosts-options.mjs';
import { createHostRun, setUpHost } from '../tools/uat/hosts-run.mjs';
import { selectPhases } from '../tools/uat/phases.mjs';
import { parseScenario } from '../tools/uat/scenario.mjs';
import { HOST_TRIGGERS } from '../tools/uat/triggers-host.mjs';
import { tempDir } from './temp-dirs.mjs';
import { facts, remote } from './uat-hosts-facts.mjs';

const trigger = HOST_TRIGGERS['turn-install-resumed'];
const RUNS = '1.17.0';

/**
 * host1 staged with an older Postbox and its consent off, @researcher’s reply that failed there as not installed and
 * was installed from at 5000, and its turn after, at 7000, on host1.
 */
function resumed({ setup = {}, reply = {}, install = { installedAt: 5000 }, second = {}, more = [] } = {}) {
  const f = facts();
  f.hosts.setup = [{ label: 'host1', staged: '1.16.1', stagedAt: 1000, runVersion: RUNS, consent: false, notInstalled: 3000, ...setup }];
  const failed = {
    id: 'i4',
    kind: 'agent',
    handle: 'researcher',
    sessionId: 's1',
    turnId: 'tu_r0',
    status: 'retried',
    at: 2500,
    error: 'This Postbox’s host program isn’t installed on host1.',
    remote: { hostId: 'ho_1', failure: 'not-installed', install },
    ...reply,
  };
  const turn = { id: 'i5', kind: 'agent', handle: 'researcher', sessionId: 's1', turnId: 'tu_r2', status: 'done', at: 7000, ...second };
  f.state.items.t1 = [...f.state.items.t1, failed, ...more, turn];
  f.events.push({ seq: 9, type: 'session', data: { id: 's1', state: 'gen', remoteTurn: remote(second.host ?? 'ho_1', 'tu_r2', 'h-2') } });
  return f;
}

test('#732 turn-install-resumed fires when the failed reply was installed from once, and its turn then finished there', () => {
  const hits = trigger.run(resumed());
  assert.equal(hits.length, 1);
  assert.equal(hits[0].at, 7000);
  assert.match(hits[0].evidence, /host1, staged with Postbox 1\.16\.1 and its consent off: @researcher’s turn failed as not installed/);
  assert.doesNotMatch(hits[0].evidence, /example\.com/, 'the host by its label, never its destination');
  assert.equal(trigger.recorded(resumed()), true);
});

test('#732 turn-install-resumed stays silent with the consent on, since Postbox installs by itself then', () => {
  assert.deepEqual(trigger.run(resumed({ setup: { consent: true } })), []);
});

test('#732 turn-install-resumed stays silent on a reply that was only retried, with no install from it', () => {
  assert.deepEqual(trigger.run(resumed({ install: null })), []);
});

test('#732 turn-install-resumed stays silent on a failure of another kind, or a reply still failed', () => {
  assert.deepEqual(trigger.run(resumed({ reply: { remote: { hostId: 'ho_1', failure: 'version', install: { installedAt: 5000 } } } })), []);
  assert.deepEqual(trigger.run(resumed({ reply: { status: 'failed' } })), [], 'an install that didn’t lead to a retry');
});

test('#732 turn-install-resumed stays silent when no turn finished there after the install, or it ran elsewhere', () => {
  assert.deepEqual(trigger.run(resumed({ second: { status: 'failed' } })), []);
  assert.deepEqual(trigger.run(resumed({ second: { at: 4000 } })), [], 'before the install');
  assert.deepEqual(trigger.run(resumed({ second: { host: 'ho_2' } })), [], 'on another host');
});

test('#732 turn-install-resumed stays silent when the person installed from two replies', () => {
  const again = { id: 'i6', kind: 'agent', handle: 'researcher', sessionId: 's1', turnId: 'tu_r1b', status: 'retried', at: 5500 };
  const more = [{ ...again, remote: { hostId: 'ho_1', failure: 'not-installed', install: { installedAt: 6000 } } }];
  assert.deepEqual(trigger.run(resumed({ more })), []);
});

test('#732 turn-install-resumed says it can’t tell in a run without hosts', () => {
  assert.equal(trigger.recorded(facts({ hosts: { hosts: [] } })), false);
});

const remotehosts = () => parseScenario(readFileSync(new URL('uat/e2e/scenarios/remotehosts.md', import.meta.url), 'utf8'));
/** A checkout with an older tag, on this run’s version. */
const repo = { current: () => RUNS, versionAt: (/** @type {string} */ t) => ({ 'v1.16.1': '1.16.1', 'v1.17.0': RUNS })[t] ?? null };
const staged = { host: ['host-a.example.com', 'host-b.example.com'], 'stage-host-version': 'v1.16.1' };

test('#732 the staged phase that names turn-install-resumed stages host1 with its consent off, and phase 4 with it on', () => {
  const nine = hostMode(staged, 'remotehosts', selectPhases(remotehosts(), [9]), repo);
  assert.equal(nine.hosts[0].consentOff, true);
  assert.equal(nine.hosts[1].consentOff, undefined, 'only host1 is staged');
  const four = hostMode(staged, 'remotehosts', selectPhases(remotehosts(), [4]), repo);
  assert.equal(four.hosts[0].consentOff, undefined, 'phase 4 waits for the install Postbox does by itself');
  assert.throws(() => hostMode({ host: staged.host, phases: '9' }, 'remotehosts', selectPhases(remotehosts(), [9]), repo), /needs an older Postbox/);
});

test('#732 phases 4 and 9 together, staged, are refused: one needs host1’s consent on, the other off', () => {
  assert.throws(
    () => hostMode({ ...staged, phases: '4,9' }, 'remotehosts', selectPhases(remotehosts(), [4, 9]), repo),
    /“Phase 4: An older Postbox on the host”.*consent.*on.*“Phase 9[^”]*”.*off.*--phases/s,
  );
});

test('#732 a staged host with consentOff gets its consent turned off through the page, and the setup says so', async () => {
  const dir = tempDir('pb-install-resumed-');
  const lines = [];
  const hr = createHostRun({
    hosts: [{ label: 'host1', destination: 'host-a.example.com', settings: {}, stage: { tag: 'v1.16.1', version: '1.16.1' }, consentOff: true }],
    placement: { researcher: 'host1' },
    launcher: null,
    root: '/repo',
    stamp: '20270101-1200',
    data: `${dir}/data`,
    log: (/** @type {string} */ l) => lines.push(l),
  });
  /** @type {any[]} */
  const asked = [];
  await setUpHost(hr, hr.hosts[0], 'pr_1', {
    addHost: async () => 'ho_1',
    makeRunFolder: async () => {},
    editHost: async () => {},
    install: async () => assert.fail('the UI’s Install isn’t used on a staged host'),
    stage: async () => {},
    version: () => RUNS,
    keepUpdated: async (/** @type {any} */ _kit, /** @type {string} */ id, /** @type {boolean} */ on) => {
      asked.push([id, on]);
      return true;
    },
  });
  assert.deepEqual(asked, [['ho_1', false]]);
  assert.equal(hr.record.setup[0].consent, false);
  assert.match(lines.join('\n'), /host1: its consent to install Postbox 1\.17\.0 by itself is off\./);
  assert.doesNotMatch(JSON.stringify(hr.record.setup) + lines.join('\n'), /example\.com|\/repo/, 'no destination or path');
});

/**
 * The driver’s consent request, run as the page would run it, over a fetch that answers as the route does. Resolves
 * to what it sent and what it resolved. @param {boolean} [on]
 */
async function consentRequest(on) {
  /** @type {any[]} */
  const sent = [];
  const fetch = async (/** @type {string} */ url, /** @type {any} */ init) => {
    sent.push({ url, method: init.method, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ ok: true, keepUpdated: JSON.parse(init.body).on }) };
  };
  const kit = { ev: (/** @type {string} */ src) => new Function('fetch', `return ${src}`)(fetch) };
  const kept = await (on === undefined ? keepUpdated(kit, 'ho_1') : keepUpdated(kit, 'ho_1', on));
  return { sent, kept };
}

test('#732 the driver turns a host’s consent off through the consent route, and on by default as before', async () => {
  assert.deepEqual(await consentRequest(false), { sent: [{ url: '/api/hosts/ho_1/keep-updated', method: 'PUT', body: { on: false } }], kept: true });
  assert.deepEqual(await consentRequest(), { sent: [{ url: '/api/hosts/ho_1/keep-updated', method: 'PUT', body: { on: true } }], kept: true });
});
