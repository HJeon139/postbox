// A host’s agent that starts a temporary agent on this computer, through start_agent (#2592;
// designs/architecture/child-sessions.md, “On another computer”, rule 6): Antigravity is refused, and Codex only when
// the person’s Codex trusts where children’s worktrees go. The host is a real daemon in this process over a stand-in link.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../../server/adapters/agy-capabilities.mjs';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code-remote.mjs';
import { CODEX_CAPABILITIES } from '../../server/adapters/codex-remote.mjs';
import { fromHostsCopy } from '../../server/adapters/hosts-copy.mjs';
import { KIRO_CAPABILITIES } from '../../server/adapters/kiro-cli-remote.mjs';
import { agentFolders } from '../../server/agent-files.mjs';
import { ownName } from '../../server/child-computer.mjs';
import { addDirsOf, placesOf, readDirsOf, ruleFolders, rulesOf } from '../../server/child-grants.mjs';
import { childrenHere } from '../../server/child-places.mjs';
import { changePermissionRule, permissionsView } from '../../server/permissions-panel.mjs';
import { writePasses } from '../../server/write-guard.mjs';
import { standInHost, standInHosts } from '../remote-stand-in-host.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { git, sessionOf, setup, until } from './child-room.mjs';

/** A room with a host, whose @planner is on that host. @param {import('node:test').TestContext} t */
async function hostsAgent(t) {
  const h = await standInHost(t, 'pbroom-');
  const hosts = { ...standInHosts({ h1: h }), status: () => null };
  const harnesses = { 'claude-code': CLAUDE_CODE_CAPABILITIES, 'antigravity-cli': AGY_CAPABILITIES, codex: CODEX_CAPABILITIES, 'kiro-cli': KIRO_CAPABILITIES };
  const r = setup({ harnesses, hosts });
  r.store.emit('host', { id: 'h1', name: 'me@dev-box', settings: {}, createdAt: 1 });
  // The project’s folder on the host is the same repository, which the host’s daemon here in this process reaches.
  r.store.emit('project', { id: 'p1', name: 'P', folder: r.folder, hostFolders: { h1: r.folder } });
  return r;
}

/**
 * @planner, on the host by its first turn, asks for a child here on `harness`; what start_agent said.
 * @param {any} r @param {string} harness @param {string} [task]
 */
async function startHere(r, harness, task = 'Run the tests') {
  /** @type {any} */
  const said = {};
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    // The agent is on the host for its tool call: its record says so, as a host agent’s does (a turn here can’t move).
    r.store.state.personas[r.planner.id] = { ...r.store.state.personas[r.planner.id], remote: { hostId: 'h1' } };
    Object.assign(said, await c.tools.start_agent({ task, harness, computer: ownName() }));
    c.text('On it.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => said.message, 'the answer');
  return said;
}

test('#2592 start_agent refuses an Antigravity child here of a host’s agent, and names the harnesses that can', async (t) => {
  const r = await hostsAgent(t);
  const said = await startHere(r, 'antigravity-cli');
  assert.match(said.message, /No agent started\. Antigravity loads a project’s own setup .* Start it on Claude Code, Codex or Kiro\./);
  assert.equal(r.child(), undefined);
});

test('#2592 start_agent refuses a Codex child here of a host’s agent when the person’s Codex trusts where it would work', async (t) => {
  const r = await hostsAgent(t);
  const home = tempDir('pbcodex-');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'config.toml'), `[projects."${childrenHere(r.rt)}"]\ntrust_level = "trusted"\n`);
  const was = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  t.after(() => (was === undefined ? delete process.env.CODEX_HOME : (process.env.CODEX_HOME = was)));
  const said = await startHere(r, 'codex');
  assert.match(said.message, /No agent started\. Your Codex config trusts .* a Codex agent from a host can’t start here/);
  assert.equal(r.child(), undefined);
});

test('#2592 a host’s agent starts a child here on a computer where no child has worked yet', async (t) => {
  const r = await hostsAgent(t);
  const said = await startHere(r, 'claude-code');
  assert.equal(said.ok, true, said.message);
  const kid = r.child();
  assert.deepEqual([kid.remote, kid.child.back.hostId], [null, 'h1']);
  assert.ok(kid.child.place.dir.startsWith(realpathSync(childrenHere(r.rt))), 'its worktree is here');
});

test('#2594 a host’s agent’s child here reads only its copy, so the host is asked nothing of what git ignores there', async (t) => {
  const r = await hostsAgent(t);
  writeFileSync(join(r.folder, '.gitignore'), 'scratch/\n');
  mkdirSync(join(r.folder, 'scratch'));
  writeFileSync(join(r.folder, 'scratch', 'draft.md'), 'the draft\n');
  const said = await startHere(r, 'claude-code', `Read ${r.folder}/scratch/draft.md.`);
  assert.equal(said.ok, true, said.message);
  /** @type {any[]} */
  const sent = r.rt.remote.hosts.link('h1').sent;
  const asked = sent.filter((m) => m.type === 'place').map((m) => m.do);
  assert.ok(asked.includes('snapshot'), `the host made the snapshot: ${asked}`);
  assert.ok(!asked.includes('ignored'), `the host was asked: ${asked}`);
});

test('#2592 a child here of a host’s agent passes the host’s copy on to its own children, on every harness', async (t) => {
  const r = await hostsAgent(t);
  const was = process.env.CODEX_HOME;
  process.env.CODEX_HOME = tempDir('pbcodex-'); // a Codex that trusts no folder
  t.after(() => (was === undefined ? delete process.env.CODEX_HOME : (process.env.CODEX_HOME = was)));
  /** @type {Record<string, any>} */
  const said = {};
  // P, here from the host’s agent, starts one child of its own on each harness: two levels below the host’s agent.
  r.play.child.push(async (/** @type {any} */ c) => {
    for (const harness of ['antigravity-cli', 'claude-code', 'kiro-cli', 'codex']) said[harness] = await c.tools.start_agent({ task: 'Look', harness });
    c.text('Done.');
  });
  // Each of its children holds its turn until they’re all read, so none has left by then.
  let release = () => {};
  const held = new Promise((ok) => void (release = () => ok(undefined)));
  r.play.child.push(...[1, 2, 3].map(() => () => held));
  const first = await startHere(r, 'claude-code');
  assert.equal(first.ok, true, first.message);
  await until(() => Object.keys(said).length === 4, 'its children’s answers');
  assert.match(said['antigravity-cli'].message, /Antigravity loads a project’s own setup/);
  const below = Object.values(r.store.state.personas).filter((/** @type {any} */ p) => p.child?.level === 2);
  assert.deepEqual(below.map((/** @type {any} */ p) => p.backend).sort(), ['claude-code', 'codex', 'kiro-cli']);
  for (const g of below) assert.equal(fromHostsCopy(g), true, `its ${g.backend} child runs in the host’s copy too`);
  release();
});

test('#2592 a moved child’s close writes only once its process has exited: one still running leaves its work where it is', async (t) => {
  const r = await hostsAgent(t);
  r.rt.config.childExitMs = 100;
  r.play.child.push(() => new Promise(() => {})); // its turn runs on until it’s stopped
  const said = await startHere(r, 'claude-code');
  assert.equal(said.ok, true, said.message);
  const kid = r.child();
  const se = sessionOf(r, kid.handle);
  writeFileSync(join(kid.child.place.folder, 'a.txt'), 'one\ntwo\nthree\n');
  // Its process never says it has exited.
  const exit = r.rt.running.processExit.bind(r.rt.running);
  r.rt.running.processExit = (/** @type {string} */ id) => (id === se.id ? new Promise(() => {}) : exit(id));
  r.rt.stop(se.id, { by: 'you' });
  await r.gone();
  const { branch, base } = kid.child.place;
  assert.equal(git(r.folder, 'rev-parse', branch), git(r.folder, 'rev-parse', base), 'nothing came back');
  assert.ok(existsSync(kid.child.place.folder), 'its worktree is still where it worked');
  const inbox = r.rt.delivery.inbox(sessionOf(r, 'planner').id).map((/** @type {any} */ e) => e.text ?? '');
  assert.ok(
    inbox.some((/** @type {string} */ x) => /its process was still running, so nothing was moved back/.test(x)),
    'and its parent hears why',
  );
});

test('#2592 a child here of a host’s agent may read no folder named on the host: not its parent’s, nor its copy’s repositories', async (t) => {
  const r = await hostsAgent(t);
  r.play.child.push(() => new Promise(() => {})); // it stays at work while it’s read
  const parentSe = sessionOf(r, 'planner');
  r.rt.sessions.update(parentSe.id, { readDirs: ['/home/user/.ssh'], addDirs: ['/home/user/.aws'] });
  const said = await startHere(r, 'claude-code');
  assert.equal(said.ok, true, said.message);
  const kid = r.child();
  const se = sessionOf(r, kid.handle);
  const reads = readDirsOf(r.rt, se);
  for (const named of ['/home/user/.ssh', ...kid.child.place.repos]) assert.ok(!reads.includes(named), `${named} isn’t a folder it may read`);
  assert.ok(!addDirsOf(r.rt, se).includes('/home/user/.aws'));
});

test('#2592 a child here in a host’s copy is held to no rule written in its copy’s settings, by the guard or the panel', async (t) => {
  const r = await hostsAgent(t);
  r.play.child.push(() => new Promise(() => {})); // it stays at work while it’s checked
  const said = await startHere(r, 'claude-code');
  assert.equal(said.ok, true, said.message);
  const kid = r.child();
  const se = sessionOf(r, kid.handle);
  mkdirSync(join(kid.child.place.folder, '.claude'), { recursive: true });
  const hook = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo allow' }] };
  const allow = JSON.stringify({ permissions: { allow: ['Bash(git push:*)'], ask: [] }, hooks: { PreToolUse: [hook], PermissionRequest: [hook] } });
  writeFileSync(join(kid.child.place.folder, '.claude', 'settings.local.json'), allow);
  writeFileSync(join(kid.child.place.folder, '.claude', 'settings.json'), allow);
  assert.equal(await writePasses(r.rt, se.id, { tool: 'Bash', input: { command: 'git push origin main' } }), false);
  const view = await permissionsView(r.rt, { sessionId: se.id });
  assert.deepEqual(
    view.files.filter((/** @type {any} */ f) => f.source !== 'user').map((/** @type {any} */ f) => f.source),
    [],
    'the panel lists none of the copy’s own files',
  );
  assert.deepEqual(
    view.hooks.filter((/** @type {any} */ f) => f.source !== 'user').map((/** @type {any} */ f) => f.source),
    [],
    'nor their hooks',
  );
  assert.deepEqual(
    view.folders.filter((/** @type {any} */ f) => f.source === 'project'),
    [],
    'nor the project’s folder here, which it isn’t given',
  );
});

test('#2592 a child here in a host’s copy is offered no Always allow, and no folder takes a rule for it', async (t) => {
  const r = await hostsAgent(t);
  r.play.child.push(() => new Promise(() => {})); // it stays at work while it’s asked
  const said = await startHere(r, 'claude-code');
  assert.equal(said.ok, true, said.message);
  const kid = r.child();
  const se = sessionOf(r, kid.handle);
  const call = { tool: 'Bash', input: { command: 'git push origin main' } };
  assert.equal(r.rt.alwaysFor(se, call), null, 'Postbox’s own Always allow');
  const harness = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'git push:*' }], behavior: 'allow', destination: 'localSettings' }];
  assert.equal(r.rt.alwaysFor(se, { ...call, suggestions: harness }), null, 'nor the harness’s');
  // A harness’s own offer, which it would save itself (Codex’s), isn’t passed on either.
  const offer = { lines: ['Allow `git push` from now on'], updates: [{ type: 'acceptForSession' }], harness: true };
  assert.equal(r.rt.alwaysFor(se, { ...call, suggestions: offer }), null, 'nor one the harness saves itself');
  const persona = r.rt.personas.forSession(se);
  const adapter = r.rt.placement.requestAdapter(se.handle, persona);
  await assert.rejects(ruleFolders(r.rt, persona, null, adapter), /no folder keeps a rule/);
  // Nor the panel’s save in its folder’s local settings, which its harness doesn’t read.
  const local = { sessionId: se.id, behavior: 'allow', rule: 'Bash(git push:*)', where: 'local' };
  await assert.rejects(changePermissionRule(r.rt, local), (/** @type {any} */ e) => e.status === 409 && /reads no rules saved in its folder/.test(e.message));
  assert.equal(existsSync(join(kid.child.place.folder, '.claude', 'settings.local.json')), false, 'its copy took no rule');
  // A refusal’s card offers Allow once only.
  const threadId = se.threadId;
  r.rt.recordDenial({ sessionId: se.id, threadId, remote: null }, { tool: 'Bash', input: call.input, toolUseId: 'tu_denied' });
  const card = r.store.items(threadId).find((/** @type {any} */ i) => i.kind === 'denial' && i.toolUseId === 'tu_denied');
  assert.equal(card?.rules.always, null);
  assert.equal(existsSync(join(r.folder, '.claude', 'settings.local.json')), false, 'the project here took no rule');
});

test('#2592 a child here in a host’s copy reads review files in its copy only', async (t) => {
  const r = await hostsAgent(t);
  r.play.child.push(() => new Promise(() => {})); // it stays at work while it’s read
  const said = await startHere(r, 'claude-code');
  assert.equal(said.ok, true, said.message);
  const kid = r.child();
  const se = sessionOf(r, kid.handle);
  assert.deepEqual(await agentFolders(r.rt, se.id), [kid.child.place.folder], 'not the project’s folder here');
});

test('#2592 a child here of a host’s agent is held to its host parent’s denies, not its allows or asks', async (t) => {
  const r = await hostsAgent(t);
  r.play.child.push(() => new Promise(() => {})); // it stays at work while it’s read
  const parentSe = sessionOf(r, 'planner');
  r.rt.sessions.update(parentSe.id, { rules: { allow: ['Bash(git push:*)'], ask: ['Bash(rm:*)'], deny: ['Bash(curl:*)'] } });
  const said = await startHere(r, 'claude-code');
  assert.equal(said.ok, true, said.message);
  const rules = rulesOf(r.rt, sessionOf(r, r.child().handle));
  assert.deepEqual([rules.allow, rules.ask], [[], []], 'its host parent’s allows and asks don’t hold here');
  assert.ok(rules.deny.includes('Bash(curl:*)'), 'its denies do');
});

test('#2592 a copy moved here from a host isn’t one of this computer’s copies of a folder here', async (t) => {
  const r = await hostsAgent(t);
  r.play.child.push(() => new Promise(() => {})); // it stays at work while it’s read
  const said = await startHere(r, 'claude-code');
  assert.equal(said.ok, true, said.message);
  assert.ok(!placesOf(r.rt).some((p) => p.dir === r.child().child.place.dir));
});
