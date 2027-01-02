// A temporary agent on another computer than its parent’s (#2592; server/child-computer.mjs, server/child-places.mjs’s
// moveTo): `computer` names it, every check asks about that computer, and its parent’s folder goes there and its branch
// comes back. The host is a real daemon in this process over a stand-in link.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code-remote.mjs';
import { computerOf, ownName } from '../../server/child-computer.mjs';
import { cantRunOn } from '../../server/child-harness.mjs';
import { asAsked, dropAt, moveTo, snapshotInUse } from '../../server/child-places.mjs';
import { workText } from '../../server/child-work-text.mjs';
import { standInHost, standInHosts } from '../remote-stand-in-host.mjs';
import { childSession, git, setup, start, until } from './child-room.mjs';

const machine = () => 'studio-mac.local';
const hostsIn = (/** @type {any[]} */ hosts) => ({ s: { hosts: Object.fromEntries(hosts.map((h) => [h.id, h])) } });

test('#2592 a computer is named as the person sees it: this one by its machine’s name, a host by its badge', () => {
  const rt = hostsIn([
    { id: 'h1', name: 'me@dev-box.corp.example.com', settings: {} },
    { id: 'h2', name: 'me@10.0.0.7', short: 'gpu', settings: {} },
    { id: 'h3', name: 'me@old', removed: true },
  ]);
  const here = { id: 'p', remote: null };
  assert.equal(ownName(machine), 'studio-mac');
  assert.deepEqual(computerOf(rt, undefined, here, machine), { at: here, moved: false, name: 'studio-mac' });
  assert.deepEqual(computerOf(rt, 'STUDIO-MAC', here, machine), { at: here, moved: false, name: 'studio-mac' }, 'its own, in any case');
  const dev = /** @type {any} */ (computerOf(rt, 'dev-box', here, machine));
  assert.deepEqual([dev.moved, dev.at.remote, dev.name], [true, { hostId: 'h1' }, 'dev-box']);
  const back = /** @type {any} */ (computerOf(rt, 'studio-mac', { id: 'p', remote: { hostId: 'h2' } }, machine));
  assert.deepEqual([back.moved, back.at.remote], [true, null], 'from a host to this computer');
  assert.match(computerOf(rt, 'old', here, machine).no ?? '', /There’s no computer called “old”\. There are: studio-mac \(Postbox’s own\), dev-box, gpu\./);
  const twice = hostsIn([
    { id: 'h1', name: 'a@box', settings: {} },
    { id: 'h2', name: 'b@box', settings: {} },
  ]);
  assert.match(
    computerOf(twice, 'box', here, machine).no ?? '',
    /More than one computer is called “box”. Give one of them a short name in its host settings, then name it by that./,
  );
});

/** A room whose agents run here, with a host that has a real daemon. @param {import('node:test').TestContext} t */
async function roomWithHost(t) {
  const h = await standInHost(t, 'pbroom-');
  const hosts = { ...standInHosts({ h1: h }), status: () => null };
  const r = setup({ harnesses: { 'claude-code': CLAUDE_CODE_CAPABILITIES }, hosts });
  r.store.emit('host', { id: 'h1', name: 'me@dev-box', settings: {}, createdAt: 1 });
  return { r, h };
}

test('#2592 an agent here starts one on a host: its folder goes there, and it’s on the host', async (t) => {
  const { r, h } = await roomWithHost(t);
  const said = start(r, 'Add a line to a.txt', { computer: 'dev-box' });
  await until(() => said.message || said.ok === false, 'the answer');
  assert.equal(said.ok, true, said.message);
  assert.match(said.message, /, on dev-box\./);
  const kid = r.child();
  assert.deepEqual(kid.remote, { hostId: 'h1' });
  assert.ok(kid.child.place.dir.startsWith(join(realpathSync(h.home), 'postbox-work', 'children')), 'its worktree is on the host');
  assert.equal(readFileSync(join(kid.child.place.folder, 'a.txt'), 'utf8'), 'one\ntwo\n', 'with its parent’s uncommitted work');
  assert.deepEqual(kid.child.back, { hostId: null, repo: realpathSync(r.folder), name: kid.child.place.dir.split('/').at(-1), base: kid.child.place.base });
  // What it changes there comes back here as its branch when it leaves, however it ends.
  writeFileSync(join(kid.child.place.folder, 'a.txt'), 'one\ntwo\nthree\n');
  r.rt.stop(childSession(r).id, { by: 'you' });
  await r.gone();
  const branch = kid.child.place.branch;
  const patch = git(r.folder, 'diff-tree', '-p', '--binary', kid.child.place.base, branch);
  assert.match(patch, /\+three/, 'its branch is in its parent’s repository');
  assert.equal(git(r.folder, 'for-each-ref', 'refs/postbox/'), '', 'and its snapshot let go');
  const [result] = r.results();
  assert.ok(result.includes(`git -C '${realpathSync(r.folder)}' diff-tree`), 'its command applies it in its parent’s repository');
  assert.doesNotMatch(result, /\.cache/, 'not in the host’s copy');
});

test('#2594 a child on a host keeps there what it left that git ignores, and its result says that folder is on that computer', async (t) => {
  const { r, h } = await roomWithHost(t);
  writeFileSync(join(r.folder, '.gitignore'), 'out/\n'); // its parent’s, not yet committed, which the snapshot carries
  const said = start(r, 'Write a report', { computer: 'dev-box' });
  await until(() => said.message || said.ok === false, 'the answer');
  assert.equal(said.ok, true, said.message);
  const kid = r.child();
  mkdirSync(join(kid.child.place.folder, 'out'));
  writeFileSync(join(kid.child.place.folder, 'out', 'report.md'), 'what it found\n');
  r.rt.stop(childSession(r).id, { by: 'you' });
  await r.gone();
  const kept = join(realpathSync(h.home), 'postbox-work', 'children', 'kept', kid.child.place.dir.split('/').at(-1));
  assert.ok(r.results()[0].includes(`kept them in ${kept}, on the computer it worked on: out/.`), r.results()[0]);
});

test('#2594 a child on another computer reads only its copy, so an ignored draft’s path in its task is its copy’s, as before', async (t) => {
  const { r } = await roomWithHost(t);
  writeFileSync(join(r.folder, '.gitignore'), 'scratch/\n');
  mkdirSync(join(r.folder, 'scratch'));
  writeFileSync(join(r.folder, 'scratch', 'draft.md'), 'the draft\n');
  /** @type {any[]} */
  const sent = [];
  const send = r.rt.delivery.send.bind(r.rt.delivery);
  r.rt.delivery.send = (/** @type {any} */ entry) => send(sent.push(entry) && entry);
  start(r, `Read ${r.folder}/scratch/draft.md.`, { computer: 'dev-box' });
  const { threadId, itemId } = await until(() => sent.find((e) => e.source === 'task'), 'its task');
  const task = r.store.items(threadId).find((/** @type {any} */ i) => i.id === itemId).text;
  assert.ok(task.includes(`Read ${r.child().child.place.dir}/scratch/draft.md.`), task);
  r.rt.stop(childSession(r).id, { by: 'you' });
  await r.gone();
});

test('#2592 the result of a child on another computer names the files it changed that set up agents and tools', async (t) => {
  const { r } = await roomWithHost(t);
  const said = start(r, 'Add a hook', { computer: 'dev-box' });
  await until(() => said.message, 'the answer');
  const kid = r.child();
  mkdirSync(join(kid.child.place.dir, '.githooks'), { recursive: true });
  writeFileSync(join(kid.child.place.dir, '.githooks', 'pre-commit'), '#!/bin/sh\n');
  writeFileSync(join(kid.child.place.folder, 'a.txt'), 'x\n');
  r.rt.stop(childSession(r).id, { by: 'you' });
  await r.gone();
  assert.match(r.results()[0], /changed what sets up agents and tools: \.githooks\/pre-commit\. Read it before you apply anything/);
});

test('#2592 `here` can’t go to another computer, and a name that isn’t one is refused with the names', async (t) => {
  const { r } = await roomWithHost(t);
  const a = start(r, 'Run the tests', { computer: 'dev-box', here: true });
  await until(() => a.message, 'the answer');
  assert.match(a.message, /Only your own computer has your folder, so `here` can’t go with `computer` dev-box/);
  const b = start(r, 'Run the tests', { computer: 'nowhere' });
  await until(() => b.message, 'the answer');
  assert.match(b.message, /There’s no computer called “nowhere”\. There are: .* \(Postbox’s own\), dev-box\./);
});

test('#2592 even its parent’s harness must be on the other computer, where the child runs', () => {
  const placement = (/** @type {any} */ remote, /** @type {string} */ b) => {
    if (remote && b !== 'claude-code') throw new Error('not there');
    return remote;
  };
  const rt = { adapters: { runsHere: () => true }, placement: { placement } };
  const parent = { backend: 'codex', tools: ['shell', 'web.fetch'], permissionMode: 'auto', remote: null };
  assert.equal(cantRunOn(rt, 'codex', parent), null, 'where its parent runs, as ever');
  assert.match(cantRunOn(rt, 'codex', { ...parent, remote: { hostId: 'h1' } }, 'dev-box') ?? '', /^Codex isn’t on dev-box\. On dev-box: claude-code\.$/);
});

test('#2592 one moved to a host but dropped before it starts lets go of its parent’s snapshot', async (t) => {
  const { r, h } = await roomWithHost(t);
  const parent = { id: 'p', remote: null };
  const at = { ...parent, remote: { hostId: 'h1' } };
  const o = { folder: r.folder, name: 'th_1-quiet-mesa', branch: 'postbox/quiet-mesa' };
  const { place, back } = await moveTo(r.rt, parent, at, o);
  assert.match(git(r.folder, 'for-each-ref', 'refs/postbox/snapshots/'), new RegExp(back.base));
  await dropAt(r.rt, parent, place, back, at);
  assert.equal(git(r.folder, 'for-each-ref', 'refs/postbox/'), '');
  assert.equal(existsSync(place.dir), false, 'and its worktree on the host is gone');
  assert.ok(place.dir.startsWith(realpathSync(h.home)));
});

test('#2592 a parent’s snapshot is in use while another child of it, moved elsewhere, is still at work', () => {
  const back = { hostId: null, repo: '/p', name: 'n', base: 'a'.repeat(40) };
  const kid = (/** @type {string} */ id, /** @type {any} */ b) => ({ id, child: { parent: 'p', back: b } });
  const personas = { k1: kid('k1', back), k2: kid('k2', { ...back, name: 'm' }), k3: kid('k3', { ...back, base: 'b'.repeat(40) }) };
  const sessions = { s1: { id: 's1', personaId: 'k1' }, s2: { id: 's2', personaId: 'k2' }, s3: { id: 's3', personaId: 'k3' } };
  const rt = /** @type {any} */ ({
    store: { pending: { sessions: () => sessions, persona: (/** @type {string} */ id) => personas[/** @type {'k1'} */ (id)] } },
  });
  assert.equal(snapshotInUse(rt, back, 'k1'), true, 'k2 works from the same snapshot');
  assert.equal(snapshotInUse(rt, back, 'k2'), true);
  assert.equal(snapshotInUse(rt, { ...back, base: 'b'.repeat(40) }, 'k3'), false, 'k3 alone works from its own');
});

test('#2592 a moved child’s result names the setup changes it gave back or left out, in any case', () => {
  const place = { dir: '/h/c', repo: '/h/c.git', branch: 'postbox/a', base: 'a'.repeat(40) };
  const back = { hostId: null, repo: '/here/app', name: 'n', base: 'a'.repeat(40) };
  const text = workText({ branch: 'postbox/a', files: ['web/.Claude/settings.json', 'a.txt'], more: 0, dropped: ['.mcp.json'] }, place, back);
  assert.match(text, /changed what sets up agents and tools: web\/\.Claude\/settings\.json/);
  assert.match(text, /Postbox left out its changes to what sets up agents: \.mcp\.json/);
});

test('#2592 a moved child’s result names its setup changes by the one list the checkout and the close use', () => {
  const place = { dir: '/h/c', repo: '/h/c.git', branch: 'postbox/a', base: 'a'.repeat(40) };
  const back = { hostId: null, repo: '/here/app', name: 'n', base: 'a'.repeat(40) };
  const files = ['.mcp.json', 'web/.codex/config.toml', '.agents/x', '.gemini/y', '.cl\u200Caude/z', '.GitHooks/pre-commit', 'web/package.json', 'a.txt'];
  const text = workText({ branch: 'postbox/a', files, more: 0 }, place, back);
  const named = text.match(/sets up agents and tools: ([^\n]*?)\. Read it/)?.[1].split(', ') ?? [];
  assert.deepEqual(named, files.slice(0, -1));
});

test('#2592 a worktree moved here is the one asked for only at its name in this computer’s children’s folder, as it really is', () => {
  const root = '/private/var/data/worktrees/children';
  const place = (/** @type {string} */ dir) => ({ dir, folder: `${dir}/web`, branch: 'postbox/a', repo: '', base: '' });
  assert.equal(asAsked(place(`${root}/th_1-a`), 'th_1-a', 'postbox/a', root), true);
  assert.equal(asAsked(place('/elsewhere/postbox-work/children/th_1-a'), 'th_1-a', 'postbox/a', root), false, 'a host’s folder of children isn’t this one');
  assert.equal(asAsked(place(`${root}/x/th_1-a`), 'th_1-a', 'postbox/a', root), false, 'nor a folder below it');
  assert.equal(asAsked(place(`${root}/th_1-a`), 'th_1-a', 'postbox/b', root), false, 'nor another branch');
});
