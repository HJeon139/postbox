// The name a host reached by an IP address gives itself (#2716): the daemon’s welcome says its `hostname`, Postbox keeps
// it on the host as `machine` (server/remote/host-machine.mjs), and agents and the badge go by it
// (shared/host-badge.mjs, server/child-computer.mjs).

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { hostname } from 'node:os';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { computers } from '../server/child-computer.mjs';
import { keepMachine } from '../server/remote/host-machine.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { validateMessage } from '../shared/remote-protocol.mjs';
import { hello, setup } from './remote-daemon-setup.mjs';
import { welcome } from './remote-protocol-cases.mjs';

test('#2716 the daemon’s welcome says the host’s own hostname, and Postbox takes it', async () => {
  const s = setup();
  try {
    const { welcome: w } = await hello(s);
    assert.equal(w.machine, hostname());
    assert.ok(validateMessage('daemon-to-postbox', w).ok);
  } finally {
    await s.done();
  }
  assert.ok(validateMessage('daemon-to-postbox', { type: 'welcome', ...welcome }).ok, 'an older daemon’s, without it, too');
  const long = validateMessage('daemon-to-postbox', { type: 'welcome', ...welcome, machine: 'x'.repeat(256) });
  assert.equal(long.ok, false);
  assert.match(String(long.error), /welcome\.machine/);
});

/** A runtime with hosts, and a host manager whose welcomes a test sets. */
function withHosts() {
  const rt = new Runtime({
    store: new Store(null),
    adapters: new AdapterRegistry().register({ name: 'mock', deliver: async () => {} }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [] },
  });
  /** @type {Record<string, any>} */
  const said = {};
  const hosts = rt.hostService;
  hosts.manager = Object.assign(new EventEmitter(), { status: (/** @type {string} */ id) => said[id] ?? null, refresh: async () => {} });
  /** The host’s daemon welcomes Postbox, saying `machine` (or nothing, as an older one does). @param {string} id @param {string} [machine] */
  const welcomes = (id, machine) => {
    said[id] = { state: 'connected', welcome: { ...welcome, ...(machine === undefined ? {} : { machine }) } };
    keepMachine(hosts, id, () => 'mini.local');
  };
  const names = () => computers(rt, () => 'mini.local').map((c) => c.name);
  return { rt, welcomes, names };
}

test('#2716 a host reached by an IP address goes by its own hostname once it has said it, and keeps it while away', () => {
  const { rt, welcomes, names } = withHosts();
  const h = rt.addHost({ name: 'ubuntu@203.0.113.240' });
  const before = names()[1];
  assert.match(before, /^host-[a-z0-9]{3}$/, 'before it answers, no part of its address');
  welcomes(h.id, 'GPU-Box.example.com');
  assert.equal(rt.s.hosts[h.id].machine, 'gpu-box');
  assert.deepEqual(names(), ['mini', 'gpu-box']);
  welcomes(h.id);
  assert.equal(rt.s.hosts[h.id].machine, 'gpu-box', 'an older daemon’s welcome leaves it as it was');
  welcomes(h.id, 'trainer');
  assert.equal(names()[1], 'trainer', 'it follows the host when the host’s own name changes');
  welcomes(h.id, 'ip-172-31-5-9');
  assert.equal(names()[1], before, 'a name that’s no name goes back to the one before it answered');
  rt.updateHost(h.id, { short: 'gpu' });
  welcomes(h.id, 'trainer');
  assert.equal(names()[1], 'gpu', 'the person’s short name wins');
});

test('#2716 a name another computer has is not taken: that host keeps “host-” and its id’s start', () => {
  const { rt, welcomes, names } = withHosts();
  const a = rt.addHost({ name: 'ubuntu@203.0.113.240' });
  const b = rt.addHost({ name: 'ubuntu@203.0.113.241' });
  const c = rt.addHost({ name: 'me@198.51.100.9' });
  welcomes(a.id, 'ubuntu');
  welcomes(b.id, 'ubuntu');
  welcomes(c.id, 'Mini');
  const [, na, nb, nc] = names();
  assert.equal(na, 'ubuntu', 'the first to say it keeps it');
  assert.match(nb, /^host-/, 'the second can’t have it');
  assert.match(nc, /^host-/, 'nor one named as Postbox’s own computer is');
  assert.equal(rt.s.hosts[b.id].machine, undefined);
});

test('#2716 a new destination is another machine: the name it gave goes until it answers', () => {
  const { rt, welcomes } = withHosts();
  const h = rt.addHost({ name: 'ubuntu@203.0.113.240' });
  welcomes(h.id, 'gpu-box');
  rt.updateHost(h.id, { name: 'ubuntu@203.0.113.250' });
  assert.equal(rt.s.hosts[h.id].machine, undefined);
});
