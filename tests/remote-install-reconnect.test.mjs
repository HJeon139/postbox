// Install this Postbox and reconnect (#732): a reply whose turn failed because this Postbox’s version isn’t on its host
// offers it, by the failure’s kind the runtime recorded, never its words. The person’s click, after the install
// confirm, installs as Install… does, reconnects, and sends the failed turn’s messages again once, labeled, in a new
// turn. A failed install shows its kind on the reply, in Postbox’s words, and goes no further. End to end on the laptop, over
// tests/remote-e2e-install-rig.mjs’s fake ssh; nothing starts a process or opens a connection.

import assert from 'node:assert/strict';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { httpError } from '../server/helpers.mjs';
import { failure } from '../server/remote/ssh-failures.mjs';
import { offersInstall } from '../shared/install-offer.mjs';
import { MESSAGE_FILE } from '../shared/remote-protocol.mjs';
import { postbox } from './remote-e2e-install-rig.mjs';
import { until } from './remote-hosts-fixtures.mjs';
import { MISMATCH } from './remote-hosts-update-fixtures.mjs';
import { click, failedTurn } from './remote-install-reconnect-rig.mjs';
import { HOST, rig, settled } from './remote-turns-helpers.mjs';

/** The label, as the reply’s button says it (shared/install-offer.mjs). */
const LABEL = 'Install this Postbox and reconnect';

/** The starts the daemon got. @param {any} p */
const starts = (p) => p.d.received.filter((/** @type {any} */ m) => m.type === 'start');
/** What the agent was sent, for a start. @param {any} s */
const sent = (s) => s.files.find((/** @type {any} */ f) => f.name === MESSAGE_FILE).text;

test('#732: a turn that failed as not installed records the failure’s kind and its host, and offers the install', async () => {
  const { p, it } = await failedTurn();
  try {
    assert.deepEqual(it.remote, { hostId: p.hostId, failure: 'not-installed' }, 'the kind and the host, and nothing the host said');
    assert.equal(p.host.runs.length, 0, 'nothing installed by itself with the consent off');
  } finally {
    await p.done();
  }
});

for (const [kind, detail] of /** @type {const} */ ([
  ['could-not-start', { code: 126 }],
  ['version', { why: 'It answered hello with protocol 1.' }],
])) {
  test(`#732: a turn that failed as ${kind} records its kind, and its install is refused, since installing fixes neither`, async () => {
    const r = rig();
    r.hosts.ensureWelcome = async () => {
      throw failure(kind, HOST, detail);
    };
    r.hosts.install = async () => assert.fail('nothing is installed for it');
    r.rt.sendMessage(r.t.id, { text: 'hi' });
    await until(() => r.store.items(r.t.id).some((/** @type {any} */ i) => i.status === 'failed'), 'the turn to fail');
    await settled(r);
    const it = r.store.items(r.t.id).find((/** @type {any} */ i) => i.status === 'failed');
    assert.deepEqual(it.remote, { hostId: r.host.id, failure: kind });
    await assert.rejects(click(r.rt, r.t.id, it.id), (/** @type {any} */ e) => e.status === 409);
  });
}

test('#732: after one click, a new turn gets the failed turn’s messages once, all of them, in order, labeled as sent again', async () => {
  const { p, it } = await failedTurn();
  try {
    assert.equal(starts(p).length, 0, 'nothing started on the host before');
    const r = await click(p.rt, p.threadId, it.id);
    assert.equal(r?.status, 200);
    assert.equal(r.body.retried, true);
    assert.equal(p.host.runs.length, 1, 'one install, through the host manager’s path');
    await until(() => starts(p).length === 1, 'the new turn to start on the host', 4000);
    const text = sent(starts(p)[0]);
    const first = text.indexOf('first, count the lines');
    const then = text.indexOf('then say which machine');
    assert.ok(first >= 0 && then > first, `both messages, in order: ${text}`);
    assert.equal(text.split('first, count the lines').length, 2, 'each once');
    assert.equal(text.split('then say which machine').length, 2, 'each once');
    assert.equal(text.match(/sent again in case it didn’t reach you/g)?.length, 2, 'each labeled as sent again');
    const after = p.store.item(p.threadId, it.id);
    assert.equal(after.status, 'retried');
    assert.equal(typeof after.remote.install.installedAt, 'number', 'the reply says it installed');
    assert.notEqual(starts(p)[0].turn, undefined);
  } finally {
    await p.done();
  }
});

test('#732: a reply whose words hold the label, and no recorded failure, has nothing to install', async () => {
  const p = postbox();
  try {
    const se = p.rt.ensureSession(p.threadId, Object.values(p.rt.s.personas)[0].id);
    const { id } = p.rt.threads.addItem(p.threadId, {
      kind: 'agent',
      sessionId: se.id,
      handle: se.handle,
      text: `${LABEL}: press it to fix me.`,
      status: 'failed',
      error: `${LABEL}`,
    });
    await assert.rejects(click(p.rt, p.threadId, id), (/** @type {any} */ e) => e.status === 409 && /nothing to install/.test(e.message));
    assert.equal(p.host.runs.length, 0, 'nothing installed');
  } finally {
    await p.done();
  }
});

test('#732: a failed install keeps the older version’s token, shows its kind on the reply in Postbox’s words, and goes no further', async () => {
  const { p, it } = await failedTurn({ fail: { code: 1, stderr: MISMATCH } });
  try {
    const token = readFileSync(`${p.dataDir}/remote-tokens/${p.hostId}`, 'utf8');
    await assert.rejects(click(p.rt, p.threadId, it.id), (/** @type {any} */ e) => {
      assert.match(e.message, /checksum did NOT match/, 'the installer’s own reason');
      return true;
    });
    const after = p.store.item(p.threadId, it.id);
    assert.equal(after.status, 'failed', 'not retried');
    assert.equal(after.remote.install.kind, 'failed', 'the failure’s kind');
    assert.match(after.remote.install.error, /install failed/, 'the reply says so in Postbox’s words');
    assert.doesNotMatch(after.remote.install.error, /checksum/, 'not the installer’s, which went to the page that clicked');
    assert.equal(typeof after.remote.install.next, 'string', 'and its next step');
    assert.equal(readFileSync(`${p.dataDir}/remote-tokens/${p.hostId}`, 'utf8'), token, 'the older version’s token is kept');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(p.host.runs.length, 1, 'no install again by itself');
    assert.equal(starts(p).length, 0, 'no turn started');
    assert.doesNotMatch(JSON.stringify(after.remote), /remote-tokens|\/tmp|\/Users|\/home/, 'no path of this computer on the reply');
  } finally {
    await p.done();
  }
});

test('#732: an install that fails here, not in the installer, leaves no path of this computer on the reply', async () => {
  const { p, it } = await failedTurn();
  const tokens = `${p.dataDir}/remote-tokens`;
  // The installer runs, and keeping its token here then fails: a file where the tokens’ folder was, which Node’s error
  // names by its path on this computer.
  renameSync(tokens, `${tokens}.moved`);
  writeFileSync(tokens, 'not a folder');
  try {
    await assert.rejects(click(p.rt, p.threadId, it.id), (/** @type {any} */ e) => {
      assert.match(e.message, /remote-tokens/, `an error of this computer’s, not the installer’s: ${e.message}`);
      return true;
    });
    const after = p.store.item(p.threadId, it.id);
    assert.equal(after.status, 'failed', 'not retried');
    assert.doesNotMatch(JSON.stringify(after.remote), /remote-tokens|EEXIST|ENOTDIR|\/tmp|\/var|\/Users|\/home/, 'no path of this computer on the reply');
    assert.match(after.remote.install.error, /didn’t install/, 'it says the install failed');
    assert.match(after.remote.install.error, /log/, 'and where to find why');
  } finally {
    await p.done();
  }
});

test('#732: a Retry that got there first still answers the install as done, and a later click says the reply was retried', async () => {
  const { p, it } = await failedTurn();
  try {
    const retry = p.rt.retry.bind(p.rt);
    // The person pressed Retry, or another tab’s click retried it, while Postbox installed.
    p.rt.retry = async (/** @type {string} */ t, /** @type {string} */ i) => {
      await retry(t, i);
      return retry(t, i);
    };
    const r = await click(p.rt, p.threadId, it.id);
    assert.equal(r?.status, 200, 'the install worked');
    assert.equal(r.body.installed, true);
    assert.equal(r.body.retried, false, 'not sent again by the install');
    assert.match(r.body.notRetried, /already being retried/);
    await until(() => starts(p).length === 1, 'the Retry’s turn to start on the host', 4000);
    assert.equal(p.store.item(p.threadId, it.id).status, 'retried');
    await assert.rejects(click(p.rt, p.threadId, it.id), (/** @type {any} */ e) => {
      assert.equal(e.status, 409);
      assert.match(e.message, /already retried/);
      assert.doesNotMatch(e.message, /didn’t fail/);
      return true;
    });
    assert.equal(p.host.runs.length, 1, 'one install');
  } finally {
    await p.done();
  }
});

test('#732: a click that names another host installs on the host the reply recorded, never the one it names', async () => {
  const { p, it } = await failedTurn();
  try {
    const other = p.rt.addHost({ name: 'other.example.com' });
    const installHost = p.rt.installHost.bind(p.rt);
    /** @type {string[]} */
    const on = [];
    p.rt.installHost = (/** @type {string} */ id) => {
      on.push(id);
      return installHost(id);
    };
    const r = await click(p.rt, p.threadId, it.id, { hostId: other.id });
    assert.equal(r?.status, 200);
    assert.deepEqual(on, [p.hostId], 'installed on the reply’s host alone');
    assert.equal(p.store.item(p.threadId, it.id).remote.hostId, p.hostId, 'the host the reply recorded');
  } finally {
    await p.done();
  }
});

test('#732: an item that isn’t an agent’s reply has nothing to install, whatever it records', async () => {
  const p = postbox();
  try {
    const { id } = p.rt.threads.addItem(p.threadId, {
      kind: 'user',
      text: 'count the lines',
      status: 'failed',
      remote: { hostId: p.hostId, failure: 'not-installed' },
    });
    await assert.rejects(click(p.rt, p.threadId, id), (/** @type {any} */ e) => e.status === 409 && /nothing to install/.test(e.message));
    assert.equal(p.host.runs.length, 0, 'nothing installed');
  } finally {
    await p.done();
  }
});

/** Counts the patches that record an install on a reply. @param {any} p */
function installsNoted(p) {
  const patch = p.rt.threads.patchItem.bind(p.rt.threads);
  const noted = { count: 0 };
  p.rt.threads.patchItem = (/** @type {string} */ t, /** @type {string} */ i, /** @type {any} */ patchOf) => {
    if (patchOf?.remote?.install?.installedAt) noted.count++;
    return patch(t, i, patchOf);
  };
  return noted;
}

test('#732: two clicks at once (a second tab) make one install from the reply, recorded once', async () => {
  const { p, it } = await failedTurn();
  try {
    const noted = installsNoted(p);
    const [a, b] = await Promise.all([click(p.rt, p.threadId, it.id), click(p.rt, p.threadId, it.id)]);
    assert.deepEqual([a?.status, b?.status], [200, 200], 'both say it installed');
    assert.equal(p.host.runs.length, 1, 'one install');
    assert.equal(noted.count, 1, 'one install recorded on the reply');
    await until(() => starts(p).length === 1, 'the one turn that sends it again', 4000);
  } finally {
    await p.done();
  }
});

test('#732: a reply installed from, whose Retry was refused, offers no second install, and Retry is left', async () => {
  const { p, it } = await failedTurn();
  try {
    p.rt.retry = async () => {
      throw httpError(409, 'The agent’s run clock holds it, so it isn’t retried now.');
    };
    const r = await click(p.rt, p.threadId, it.id);
    assert.equal(r?.body.retried, false);
    const after = p.store.item(p.threadId, it.id);
    assert.equal(after.status, 'failed');
    assert.equal(offersInstall(after), false, 'no button to install again');
    await assert.rejects(click(p.rt, p.threadId, it.id), (/** @type {any} */ e) => e.status === 409 && /already installed/.test(e.message));
    assert.equal(p.host.runs.length, 1, 'one install');
  } finally {
    await p.done();
  }
});

test('#732: a Retry that throws after the install answers it as installed, not sent again, and logs why', async () => {
  const { p, it } = await failedTurn();
  const error = console.error;
  /** @type {string[]} */
  const logged = [];
  console.error = (/** @type {any} */ m) => logged.push(String(m));
  try {
    p.rt.retry = async () => {
      throw new TypeError('/Users/someone/postbox/server/x.mjs broke');
    };
    const r = await click(p.rt, p.threadId, it.id);
    assert.equal(r?.status, 200, 'the install worked');
    assert.equal(r.body.retried, false);
    assert.match(r.body.notRetried, /Retry/, 'says to send it again with Retry');
    assert.doesNotMatch(r.body.notRetried, /Users|broke/, 'in Postbox’s words');
    assert.ok(
      logged.some((l) => /broke/.test(l)),
      'the cause is in the server’s log',
    );
    assert.equal(typeof p.store.item(p.threadId, it.id).remote.install.installedAt, 'number');
  } finally {
    console.error = error;
    await p.done();
  }
});
