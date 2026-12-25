// A Codex child here of an agent on a host relies on Codex’s own trust, checked (#2592; designs/architecture/
// child-sessions.md, “On another computer”, rule 6; the owner, 23 December 2026: “Rely on it, checked”): Codex loads a
// project’s config and hooks only for a folder its person trusted, so the start is refused if a trusted folder covers
// where children’s worktrees go, or if the config can’t be read.

import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { codexHomeOf, codexTrustRefusal } from '../server/child-codex-trust.mjs';
import { fakeAppServer } from './codex-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A Codex home with this config, and where children’s worktrees go. @param {string | null} config */
function setup(config) {
  const home = tempDir('pbcodex-');
  const children = join(tempDir('pbdata-'), 'worktrees', 'children');
  mkdirSync(children, { recursive: true });
  if (config !== null) writeFileSync(join(home, 'config.toml'), config.replaceAll('CHILDREN', children));
  return { home, children };
}

test('#2592 a Codex child here of a host’s agent starts when no trusted folder covers the children’s worktrees', async () => {
  const { home, children } = setup('model = "x"\n\n[projects."/Users/me/elsewhere"]\ntrust_level = "trusted"\n');
  assert.equal(await codexTrustRefusal({ codexHome: home, children }), null);
  const none = setup(null);
  assert.equal(await codexTrustRefusal({ codexHome: none.home, children: none.children }), null, 'no config at all trusts nothing');
});

test('#2592 one is refused when a trusted folder covers the children’s worktrees, above them or in them', async () => {
  for (const at of ['CHILDREN/..', 'CHILDREN', 'CHILDREN/th_1-a']) {
    const { home, children } = setup(`[projects."${at}"]\ntrust_level = "trusted"\n`);
    assert.match((await codexTrustRefusal({ codexHome: home, children })) ?? '', /trusts .* where Postbox puts temporary agents’ worktrees/, at);
  }
  const quoted = setup('[projects.\'CHILDREN\']\ntrust_level = "trusted"\n');
  assert.match((await codexTrustRefusal({ codexHome: quoted.home, children: quoted.children })) ?? '', /trusts/);
  const untrusted = setup('[projects."CHILDREN"]\ntrust_level = "untrusted"\n');
  assert.equal(await codexTrustRefusal({ codexHome: untrusted.home, children: untrusted.children }), null, 'a folder marked untrusted trusts nothing');
});

test('#2592 one is refused when the Codex config can’t be read, or holds projects in a form Postbox can’t read', async () => {
  const { home, children } = setup('[projects."/x"]\ntrust_level = "trusted"\n');
  chmodSync(join(home, 'config.toml'), 0o000);
  assert.match((await codexTrustRefusal({ codexHome: home, children })) ?? '', /couldn’t read/);
  chmodSync(join(home, 'config.toml'), 0o600);
  const inline = setup('projects = { "/x" = { trust_level = "trusted" } }\n');
  assert.match((await codexTrustRefusal({ codexHome: inline.home, children: inline.children })) ?? '', /couldn’t read/);
});

test('#2592 other ways TOML can write a trusted project are read, or refused, never passed', async () => {
  const forms = [
    '["projects"."CHILDREN"]\ntrust_level = "trusted"\n',
    '[projects."CHILDREN"]\n"trust_level" = "trusted"\n',
    '[projects."CHILDREN"]\ntrust_level = """trusted"""\n',
    "[\"projects\".'CHILDREN']\n'trust_level' = 'trusted'\n",
    '[[projects]]\npath = "CHILDREN"\ntrust_level = "trusted"\n',
  ];
  for (const form of forms) {
    const { home, children } = setup(form);
    assert.notEqual(await codexTrustRefusal({ codexHome: home, children }), null, form);
  }
  // A path with a letter written as a \u escape is a key with a backslash, which is refused, by its line.
  const { home, children } = setup('[projects."CHILDREN"]\ntrust_level = "trusted"\n');
  const text = `[projects."${children.replace('children', '\\u0063hildren')}"]\ntrust_level = "trusted"\n`;
  writeFileSync(join(home, 'config.toml'), text);
  assert.match((await codexTrustRefusal({ codexHome: home, children })) ?? '', /line 1 is in a form Postbox doesn’t read/);
});

test('#2592 only forms the check reads in full are read: a key with an escape, or any line in another form, refuses by its number', async () => {
  const forms = [
    '["\\u0070rojects"."CHILDREN"]\n"\\u0074rust_level" = "trusted"\n',
    '"\\u0070rojects"."CHILDREN"."\\u0074rust_level" = "trusted"\n',
    'model = "x"\n["a\\\\b"]\nk = 1\n',
    'model = "x"\n\n= "y"\n',
  ];
  for (const form of forms) {
    const { home, children } = setup(form);
    assert.match((await codexTrustRefusal({ codexHome: home, children })) ?? '', /line \d+ is in a form Postbox doesn’t read/, form);
  }
  // What Codex writes, and other forms read in full, still pass: arrays over several lines, strings with escapes in values,
  // and a multi-line string whose text looks like a trust but isn’t one.
  const fine = setup(
    [
      'model = "gpt"',
      '[mcp_servers.docs]',
      'command = "npx"',
      'args = [',
      '  "-y", # the package',
      '  "docs\\"x[",',
      ']',
      'env = { A = "1" }',
      'note = """',
      '[projects."CHILDREN"]',
      'trust_level = "trusted"',
      '"""',
      '',
      '[projects."/Users/me/elsewhere"]',
      'trust_level = "trusted"',
      '',
    ].join('\n'),
  );
  assert.equal(await codexTrustRefusal({ codexHome: fine.home, children: fine.children }), null);
  // A dotted key that spells the trust in bare and plain quoted parts is read as the trust it is.
  const dotted = setup('projects."CHILDREN".trust_level = "trusted"\n');
  assert.match((await codexTrustRefusal({ codexHome: dotted.home, children: dotted.children })) ?? '', /trusts/);
});

test('#2592 a string with an escape outside TOML 1.0’s refuses by its line, since a newer TOML reads it as a letter', async () => {
  for (const value of ['"\\x74rusted"', '"tru\\e"', '"\\/trusted"']) {
    const { home, children } = setup(`[projects."CHILDREN"]\ntrust_level = ${value}\n`);
    assert.match((await codexTrustRefusal({ codexHome: home, children })) ?? '', /line 2 is in a form Postbox doesn’t read/, value);
  }
  const { home, children } = setup('[projects."CHILDREN"]\ntrust_level = "tru\\u0073ted"\n');
  assert.match((await codexTrustRefusal({ codexHome: home, children })) ?? '', /trusts/, 'a \\u escape is read as the letter it names');
});

test('#2592 escapes are read in pairs: an escaped backslash before a letter is text, and a string with one passes', async () => {
  // Strings a person writes: a Windows path and a shell command, each with an escaped backslash.
  const fine = setup('x = "C:\\\\Users\\\\me"\ny = "echo \\\\$HOME"\n[projects."/Users/me/elsewhere"]\ntrust_level = "trusted"\n');
  assert.equal(await codexTrustRefusal({ codexHome: fine.home, children: fine.children }), null);
  // Each of these trusts where children’s worktrees go, or can’t be read: none passes.
  const cases = [
    '[projects."/w/children"]\ntrust_level = "\\U00000074rusted"\n',
    'x = "a\\\\e"\n[projects."/w/children"]\ntrust_level = "trusted"\n',
    'x = "\\\\\\e"\n[projects."/w/children"]\ntrust_level = "trusted"\n',
    'x = "\\ "\n[projects."/w/children"]\ntrust_level = "trusted"\n',
    'x = "\\u12"\n[projects."/w/children"]\ntrust_level = "trusted"\n',
    'x = "\\U0001F600"\n[projects."/w/children"]\ntrust_level = "trusted"\n',
    'x = "\\U00110000"\n[projects."/w/children"]\ntrust_level = "trusted"\n',
  ];
  for (const text of cases) {
    const { home, children } = setup(text.replaceAll('/w/children', 'CHILDREN'));
    assert.notEqual(await codexTrustRefusal({ codexHome: home, children }), null, text);
  }
});

test('#2592 the Codex folder is read as the agent’s Codex finds it, from the environment it runs with', () => {
  assert.equal(codexHomeOf({ HOME: '/home/user' }), join('/home/user', '.codex'));
  assert.equal(codexHomeOf({ HOME: '/home/user', CODEX_HOME: '/opt/codex' }), '/opt/codex');
});

test('#2592 each Codex turn of a child here in a host’s copy is checked again, so a trust added later stops the next', async (t) => {
  const data = tempDir('pbdata-');
  const workRoot = join(data, 'workspaces');
  const children = join(data, 'worktrees', 'children');
  const folder = join(children, 'th_1-a');
  mkdirSync(folder, { recursive: true });
  const home = tempDir('pbcodex-');
  const was = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  t.after(() => (was === undefined ? delete process.env.CODEX_HOME : (process.env.CODEX_HOME = was)));
  writeFileSync(join(home, 'config.toml'), `[projects."${children}"]\ntrust_level = "trusted"\n`);
  let spawned = 0;
  const adapter = new CodexAdapter({ workRoot, spawnImpl: /** @type {any} */ (() => ++spawned && fakeAppServer([])) });
  const persona = { handle: 'kid', backend: 'codex', folder, permissionMode: 'auto', child: { hostsCopy: true } };
  const ctx = /** @type {any} */ ({ persona, project: null, state: {}, signal: new AbortController().signal, text() {}, saveState() {} });
  await assert.rejects(adapter.deliver({}, { kind: 'user', text: 'go' }, ctx), /Your Codex config trusts/);
  assert.equal(spawned, 0, 'Codex never started');
});

test('#2592 a trusted folder that’s a link to where children’s worktrees go is read as the folder it points at', async () => {
  const { home, children } = setup(null);
  const link = join(tempDir('pblink-'), 'to-children');
  symlinkSync(children, link);
  writeFileSync(join(home, 'config.toml'), `[projects."${link}"]\ntrust_level = "trusted"\n`);
  assert.match((await codexTrustRefusal({ codexHome: home, children })) ?? '', /trusts/);
});
