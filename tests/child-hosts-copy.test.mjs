// A temporary agent here of an agent on a host starts its harness with the project’s own settings off (#2592;
// designs/architecture/child-sessions.md, “On another computer”, the sixth security rule): its copy of the project came
// from the host, and a task can ask it to write a setup there itself.

import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { addDirsFor } from '../server/adapters/claude-admit.mjs';
import { claudeArgs } from '../server/adapters/claude-code-args.mjs';
import { hostsCopyRefusal, inHostsCopy } from '../server/adapters/hosts-copy.mjs';
import { KiroCliAdapter, kiroArgs, kiroFolders } from '../server/adapters/kiro-cli.mjs';
import { fakeCtx, fakeSpawn, fixture } from './kiro-cli-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

const fromHost = { child: { back: { hostId: 'h1', repo: '/srv/app', name: 'n', base: 'a'.repeat(40) } }, remote: null };
const claude = (/** @type {any} */ persona) => claudeArgs({ persona: { model: 'mock', ...persona }, sessionId: 's', resume: false, guide: 'g' });
const after = (/** @type {string[]} */ args, /** @type {string} */ flag) => args[args.indexOf(flag) + 1];

test('#2592 Claude Code for a child here from a host loads only the person’s own settings, or none when Isolated, and no project servers', () => {
  const lean = claude({ ...fromHost, usesHostSetup: true });
  assert.equal(after(lean, '--setting-sources'), 'user');
  assert.ok(lean.includes('--strict-mcp-config'), 'no .mcp.json from its copy');
  assert.equal(after(claude({ ...fromHost, usesHostSetup: false }), '--setting-sources'), '');
  assert.equal(after(claude({ usesHostSetup: true }), '--setting-sources'), 'user,project,local', 'any other agent as before');
  assert.equal(after(claude({ ...fromHost, remote: { hostId: 'h2' }, usesHostSetup: true }), '--setting-sources'), 'user,project,local', 'or one on a host');
});

test('#2592 Kiro for a child here from a host trusts nothing in its workspace', () => {
  const args = kiroArgs({ persona: { model: 'mock', ...fromHost }, agent: 'a', prompt: 'p', stdin: true });
  assert.equal(after(args, '--workspace-trust'), 'untrusted');
  assert.ok(!kiroArgs({ persona: { model: 'mock' }, agent: 'a', prompt: 'p', stdin: true }).includes('--workspace-trust'));
});

test('#2592 Antigravity can’t start a child here of a host’s agent: it loads a setup from every folder it’s given', () => {
  assert.match(hostsCopyRefusal({ backend: 'antigravity-cli', hostsCopy: true }) ?? '', /Antigravity loads a project’s own setup/);
  assert.match(hostsCopyRefusal({ backend: 'antigravity-cli', hostsCopy: true }) ?? '', /Claude Code, Codex or Kiro/, 'it names the harnesses that can');
  assert.equal(hostsCopyRefusal({ backend: 'claude-code', hostsCopy: true }), null);
  assert.equal(hostsCopyRefusal({ backend: 'antigravity-cli', hostsCopy: false }), null);
});

test('#2592 a child runs in a host’s copy here when moved here from a host’s agent, or started here by one that does', () => {
  const here = { remote: null };
  const host = { remote: { hostId: 'h1' } };
  assert.equal(inHostsCopy(host, here), true, 'moved here from a host’s agent');
  assert.equal(inHostsCopy(host, host), false, 'on its parent’s host, as ever');
  assert.equal(inHostsCopy(here, host), false, 'sent from here to a host');
  assert.equal(inHostsCopy(here, here), false, 'here, of an agent here');
  const inCopy = { remote: null, child: { hostsCopy: true } };
  assert.equal(inHostsCopy(inCopy, inCopy), true, 'here, of a child in a host’s copy');
  assert.equal(inHostsCopy(inCopy, host), false, 'sent from that child to a host');
});

test('#2592 each Antigravity turn of an agent in a host’s copy is refused, as when its harness is changed after its start', async () => {
  let spawned = 0;
  const adapter = new AntigravityCliAdapter({
    bin: '/bin/false',
    workRoot: tempDir('pbagy-'),
    settingsFile: join(tempDir('pbagy-'), 'settings.json'),
    spawnImpl: /** @type {any} */ (() => ++spawned),
  });
  const persona = { handle: 'kid', backend: 'antigravity-cli', permissionMode: 'auto', child: { hostsCopy: true } };
  const ctx = /** @type {any} */ ({ persona, project: null, state: {}, signal: new AbortController().signal, text() {}, saveState() {} });
  await assert.rejects(adapter.deliver({}, { kind: 'user', text: 'go' }, ctx), /Antigravity loads a project’s own setup/);
  assert.equal(spawned, 0, 'Antigravity never started');
});

test('#2592 an agent in a host’s copy is given no folder of this computer’s project besides its copy, on Claude Code or Kiro', () => {
  const ctx = { persona: { child: { hostsCopy: true } }, project: { folder: '/home/user/app' }, addDirs: ['/home/user/notes'] };
  // What the person added to its own conversation it still has.
  assert.deepEqual(addDirsFor(ctx, '/w/children/th_1-a'), ['/home/user/notes']);
  assert.deepEqual(addDirsFor({ ...ctx, persona: {} }, '/w/children/th_1-a'), ['/home/user/app', '/home/user/notes'], 'as ever for any other');
  assert.deepEqual(kiroFolders(ctx, '/w/children/th_1-a'), ['/w/children/th_1-a', '/home/user/notes']);
});

test('#2592 a Kiro turn in a host’s copy is given the folders the person added, and not the project’s here', async () => {
  const root = tempDir('pb-kiro-hosts-copy-');
  /** @type {any[]} */
  const seen = [];
  const spawnImpl = /** @type {any} */ (fakeSpawn([{ lines: fixture('first'), code: 0 }], seen));
  const adapter = new KiroCliAdapter({ workRoot: join(root, 'work'), isolatedHome: join(root, 'home'), spawnImpl, env: {} });
  const [app, copy, notes] = ['app', 'copy', 'notes'].map((n) => join(root, n));
  for (const d of [app, copy, notes]) mkdirSync(d);
  const ctx = fakeCtx();
  const persona = { ...ctx.persona, folder: copy, permissionMode: 'acceptEdits', child: { hostsCopy: true } };
  await adapter.deliver({}, { kind: 'user', text: 'Hi.' }, { ...ctx, persona, project: { folder: app }, addDirs: [notes] });
  const file = JSON.stringify(seen[0].agentFile);
  assert.equal(seen[0].cwd, copy);
  assert.ok(file.includes(notes), 'the folder the person added');
  assert.ok(!file.includes(app), 'not the project’s folder here');
});
