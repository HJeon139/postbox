// The name a host reached by an IP address gives itself (#2716): the daemon’s welcome says its `hostname`, Postbox keeps
// it on the host as `machine` (server/remote/host-machine.mjs), and agents and the badge go by it
// (shared/host-badge.mjs, server/child-computer.mjs).

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { hostname } from 'node:os';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { computerOf, computers, ownName } from '../server/child-computer.mjs';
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
    said[id] = { state: 'connected', welcome: { ...welcome, ...(machine === undefined ? {} : { machine }) }, name: rt.s.hosts[id].name };
    keepMachine(hosts, id, () => 'mini.local');
  };
  const names = () => computers(rt, () => 'mini.local').map((c) => c.name);
  /** How many times the hosts were written. */
  let writes = 0;
  rt.store.subscribe((/** @type {any} */ ev) => (writes += Number(ev.type === 'host')));
  return { rt, welcomes, names, said, writes: () => writes };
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

test('#2716 a host can’t take a name another host keeps under its short name, nor another’s “host-” name, and keeps its own at each welcome', () => {
  const { rt, welcomes, names } = withHosts();
  const a = rt.addHost({ name: 'ubuntu@203.0.113.240' });
  const b = rt.addHost({ name: 'ubuntu@203.0.113.241' });
  const [, first] = names();
  welcomes(a.id, 'gpu');
  welcomes(a.id, 'gpu');
  assert.equal(names()[1], 'gpu', 'the same name again, as at each reconnection, keeps it');
  welcomes(b.id, first);
  assert.match(names()[2], /^host-/, 'the name the first went by before it answered');
  assert.notEqual(names()[2], first);
  welcomes(b.id, 'removed');
  assert.match(names()[2], /^host-/, 'the word for a host that was removed');
  rt.updateHost(a.id, { short: 'alpha' });
  welcomes(b.id, 'gpu');
  rt.updateHost(a.id, { short: '' });
  assert.deepEqual(names().slice(1, 2), ['gpu']);
  assert.match(names()[2], /^host-/, 'the name the first keeps under its short name');
});

test('#2716 names are compared in any case, a removed host holds none, and a host reached by name keeps none', () => {
  const { rt, welcomes, names } = withHosts();
  rt.addHost({ name: 'ubuntu@203.0.113.240', short: 'GPU' });
  const b = rt.addHost({ name: 'ubuntu@203.0.113.241' });
  welcomes(b.id, 'gpu');
  assert.match(names()[2], /^host-/, 'a short name in capitals still holds its name');
  const c = rt.addHost({ name: 'ubuntu@203.0.113.242' });
  welcomes(c.id, 'trainer');
  rt.store.emit('host', { id: c.id, removed: true });
  welcomes(b.id, 'trainer');
  assert.equal(rt.s.hosts[b.id].machine, 'trainer', 'a removed host’s name is free');
  const d = rt.addHost({ name: 'me@dev-box.example.com' });
  welcomes(d.id, 'other');
  assert.equal(rt.s.hosts[d.id].machine, undefined, 'a typed machine name needs none');
  assert.equal(names().at(-1), 'dev-box');
});

test('#2716 the same welcome again writes nothing, and a save that keeps the destination keeps the name', () => {
  const { rt, welcomes, writes } = withHosts();
  const h = rt.addHost({ name: 'ubuntu@203.0.113.240' });
  welcomes(h.id, 'gpu-box');
  const after = writes();
  welcomes(h.id, 'gpu-box');
  welcomes(h.id, 'GPU-Box.example.com');
  assert.equal(writes(), after, 'no write at each reconnection');
  rt.updateHost(h.id, { name: 'ubuntu@203.0.113.240', settings: { forwardAgent: true } });
  assert.equal(rt.s.hosts[h.id].machine, 'gpu-box');
});

test('#2716 a renamed host’s old link, still needed, doesn’t give the new destination its name', () => {
  const { rt, welcomes, said } = withHosts();
  const h = rt.addHost({ name: 'ubuntu@203.0.113.240' });
  rt.updateHost(h.id, { name: 'ubuntu@203.0.113.250' });
  said[h.id] = { state: 'connected', welcome: { ...welcome, machine: 'old-box' }, name: 'ubuntu@203.0.113.240' };
  keepMachine(rt.hostService, h.id, () => 'mini.local');
  assert.equal(rt.s.hosts[h.id].machine, undefined);
  welcomes(h.id, 'new-box');
  assert.equal(rt.s.hosts[h.id].machine, 'new-box', 'the new destination’s own welcome does');
});

test('#2716 two hostnames that share a start are each themselves', () => {
  const { rt, welcomes, names } = withHosts();
  const a = rt.addHost({ name: 'ubuntu@203.0.113.240' });
  const b = rt.addHost({ name: 'ubuntu@203.0.113.241' });
  welcomes(a.id, 'gpu-node-01');
  welcomes(b.id, 'GPU-Node-02.example.com');
  assert.deepEqual(names().slice(1), ['gpu-node-01', 'gpu-node-02']);
  const picked = /** @type {any} */ (computerOf(rt, 'gpu-node-02', { id: 'p', remote: null }, () => 'mini.local'));
  assert.deepEqual(picked.at.remote, { hostId: b.id }, '`computer` takes the whole name');
  assert.match(computerOf(rt, 'gpu-node', { id: 'p', remote: null }, () => 'mini.local').no ?? '', /no computer called/, 'never a cut of it');
});

test('#2716 the person’s alias holds the whole name it equals, never a name it only starts', () => {
  const { rt, welcomes, names } = withHosts();
  rt.addHost({ name: 'ubuntu@203.0.113.240', short: 'gpu-node' });
  const b = rt.addHost({ name: 'ubuntu@203.0.113.241' });
  const c = rt.addHost({ name: 'ubuntu@203.0.113.242' });
  welcomes(b.id, 'GPU-NODE');
  welcomes(c.id, `gpu-node-${'n'.repeat(54)}`);
  const [, alias, nb, nc] = names();
  assert.equal(alias, 'gpu-node');
  assert.match(nb, /^host-/, 'a host can’t take the alias another has');
  assert.equal(nc.length, 63, 'one that only starts with it is itself');
});

test('#2716 a host’s name never changes because another host was removed, readdressed or once said no name', () => {
  for (const order of ['a first', 'b first']) {
    const { rt, welcomes, names } = withHosts();
    const a = rt.addHost({ name: 'ubuntu@203.0.113.240' });
    const b = rt.addHost({ name: 'ubuntu@203.0.113.241' });
    welcomes(a.id, 'ubuntu');
    welcomes(b.id, 'ubuntu');
    const before = names();
    assert.equal(before[1], 'ubuntu');
    assert.match(before[2], /^host-/);
    // After a restart the two reconnect in either order.
    const back = order === 'a first' ? [a.id, b.id] : [b.id, a.id];
    for (const id of back) welcomes(id, 'ubuntu');
    assert.deepEqual(names(), before, `${order}: as they were`);
    welcomes(a.id, 'localhost');
    welcomes(b.id, 'ubuntu');
    assert.equal(names()[2], before[2], `${order}: not when the other once says no name`);
    welcomes(a.id, 'ubuntu');
    assert.equal(names()[1], 'ubuntu', `${order}: which takes its own back`);
    rt.updateHost(a.id, { name: 'ubuntu@203.0.113.250' });
    welcomes(b.id, 'ubuntu');
    assert.equal(names()[2], before[2], `${order}: not when the other is readdressed`);
    rt.store.emit('host', { id: a.id, removed: true });
    welcomes(b.id, 'ubuntu');
    assert.equal(names()[1], before[2], `${order}: not when the other is removed`);
    welcomes(b.id, 'trainer');
    assert.equal(names()[1], 'trainer', `${order}: only its own hostname changing changes it`);
  }
});

test('#2716 a name once refused is the host’s again after it says another, and a new destination starts with none refused', () => {
  const { rt, welcomes, names } = withHosts();
  const a = rt.addHost({ name: 'ubuntu@203.0.113.240' });
  const b = rt.addHost({ name: 'ubuntu@203.0.113.241' });
  const c = rt.addHost({ name: 'ubuntu@203.0.113.242' });
  welcomes(a.id, 'ubuntu');
  welcomes(b.id, 'ubuntu');
  welcomes(c.id, 'ubuntu');
  for (const n of names().slice(2)) assert.match(n, /^host-/);
  welcomes(b.id, 'trainer');
  assert.equal('refused' in rt.s.hosts[b.id], false, 'a host that goes by a name keeps none refused');
  welcomes(a.id, 'gpu');
  welcomes(b.id, 'ubuntu');
  assert.equal(names()[2], 'ubuntu', 'said afresh, once it’s free');
  welcomes(b.id, 'trainer');
  rt.updateHost(c.id, { name: 'ubuntu@203.0.113.250' });
  assert.equal('refused' in rt.s.hosts[c.id], false, 'another machine was refused nothing');
  welcomes(c.id, 'ubuntu');
  assert.equal(names()[3], 'ubuntu');
});

test('#2876 a short name another computer goes by is refused, so no two computers share a name', () => {
  const { rt, welcomes, names } = withHosts();
  const a = rt.addHost({ name: 'ubuntu@203.0.113.240' });
  const b = rt.addHost({ name: 'ubuntu@203.0.113.241' });
  welcomes(a.id, 'buildfarm-west-2');
  welcomes(b.id, 'buildfarm-west-2');
  for (const taken of ['Buildfarm-West-2', ownName(), 'removed'])
    assert.throws(
      () => rt.updateHost(b.id, { short: taken }),
      (e) => e.status === 409 && e.message.includes(taken),
      taken,
    );
  assert.throws(
    () => rt.addHost({ name: 'me@203.0.113.9', short: 'buildfarm-west-2' }),
    (e) => e.status === 409,
  );
  rt.updateHost(a.id, { name: 'ubuntu@203.0.113.250' });
  rt.updateHost(b.id, { short: 'buildfarm-west-2' });
  assert.equal(names()[2], 'buildfarm-west-2', 'once it’s free, the person types the whole name');
  rt.updateHost(a.id, { short: 'gpu' });
  rt.updateHost(a.id, { short: 'gpu', settings: {} });
  assert.equal(rt.s.hosts[a.id].short, 'gpu', 'a host keeps its own short name');
});
