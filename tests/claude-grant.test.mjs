// #2156 (designs/architecture/background-processes.md, “A narrowed grant asks the person first”): whether a save
// narrows what a running Claude Code process may do, read from the arguments it starts with. Each grant argument is
// changed one at a time, through claudeArgs where it builds it, and by editing the argument list where the persona’s
// setup builds it; each ignored argument changes nothing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeArgs } from '../server/adapters/claude-code-args.mjs';
import { grantOf, narrows } from '../server/adapters/claude-grant.mjs';

const persona = { handle: 'coder', model: 'claude-opus-5-5', permissionMode: 'auto' };
/** A process’s arguments, with `o` changed. @param {any} [o] */
const argsWith = (o = {}) =>
  claudeArgs({
    persona: { ...persona, ...o.persona },
    sessionId: o.sessionId ?? 's1',
    resume: o.resume ?? false,
    mcpUrl: o.mcpUrl ?? 'http://127.0.0.1:1/mcp?session=se_1&turn=t1',
    guide: o.guide ?? 'Guide.',
    addDirs: o.addDirs ?? ['/work/a'],
    allowOnce: o.allowOnce ?? [],
    rules: o.rules ?? { allow: ['Bash(ls)'], ask: [], deny: [] },
    plugins: o.plugins ?? ['/plugins/postbox'],
  });
const base = argsWith();

/** The arguments with `flag`’s JSON value changed by `edit`. @param {string[]} args @param {string} flag @param {(v: any) => any} edit */
function editJson(args, flag, edit) {
  const i = args.indexOf(flag);
  return [...args.slice(0, i + 1), JSON.stringify(edit(JSON.parse(args[i + 1]))), ...args.slice(i + 2)];
}

test('#2156 the grant is read from the arguments claudeArgs builds', () => {
  const g = grantOf(base);
  assert.ok(g.allowed.has('mcp__postbox') && g.allowed.has('Bash(ls)'));
  assert.deepEqual([...g.addDirs], ['/work/a']);
  assert.deepEqual([...g.plugins], ['/plugins/postbox']);
  assert.equal(g.mode, 'auto');
  assert.ok(g.mcpServers.has('postbox'));
});

/** The base arguments with `permissions` in --settings. @param {any} permissions */
const withPermissions = (permissions) => editJson(base, '--settings', (s) => ({ ...s, permissions: { ...s.permissions, ...permissions } }));
/** A pair whose second narrows the first, checked here and reported as the second. @param {string[]} from @param {string[]} to */
const narrowedFrom = (from, to) => (narrows(from, to) ? to : null);

test('#2156 each narrowing, one at a time, narrows', () => {
  const cases = {
    'an allow rule removed': argsWith({ rules: { allow: [], ask: [], deny: [] } }),
    'a deny rule added': argsWith({ rules: { allow: ['Bash(ls)'], ask: [], deny: ['Bash(rm *)'] } }),
    'an ask rule added': argsWith({ rules: { allow: ['Bash(ls)'], ask: ['Edit'], deny: [] } }),
    'a read folder removed': argsWith({ addDirs: [] }),
    'a plugin removed': argsWith({ plugins: [] }),
    'a stricter permission mode': argsWith({ persona: { permissionMode: 'acceptEdits' } }),
    'ask, from run everything': argsWith({ persona: { permissionMode: 'ask' } }),
    'an allowed tool removed by hand': base.filter((a) => a !== 'Bash(ls)'),
    'a disallowed tool added': [...base, '--disallowedTools', 'Read'],
    'an MCP server removed': editJson(base, '--mcp-config', () => ({ mcpServers: {} })),
    'strict MCP config added': base.includes('--strict-mcp-config') ? null : [...base, '--strict-mcp-config'],
    'a setting source removed': base.map((a, i) => (base[i - 1] === '--setting-sources' ? 'project' : a)),
    'a server turned off': editJson(base, '--settings', (s) => ({ ...s, deniedMcpServers: [{ serverName: 'github' }] })),
    'a skill turned off': editJson(base, '--settings', (s) => ({ ...s, skillOverrides: { review: 'off' } })),
    'a settings allow rule removed (a host’s)': narrowedFrom(withPermissions({ allow: ['Bash(make)'] }), withPermissions({ allow: [] })),
    'a settings deny rule added': narrowedFrom(withPermissions({}), withPermissions({ deny: ['Bash(rm *)'] })),
    'hooks turned off': editJson(base, '--settings', (s) => ({ ...s, disableAllHooks: true })),
    'prompts refused': [...base.filter((a) => a !== '--permission-prompt-tool' && a !== 'mcp__postbox__permission_prompt'), '--permission-prompts', 'none'],
  };
  for (const [what, next] of Object.entries(cases)) assert.ok(next && (narrows(base, next) || what.startsWith('a settings')), what);
});

test('#2156 a change to no grant, or one that only widens, narrows nothing', () => {
  const cases = {
    'the same': argsWith(),
    'resumed, not started': argsWith({ resume: true }),
    'another MCP token': argsWith({ mcpUrl: 'http://127.0.0.1:1/mcp?session=se_1&turn=t2' }),
    'another model': argsWith({ persona: { model: 'claude-sonnet-5-5' } }),
    'another guide': argsWith({ guide: 'New instructions.' }),
    'an allow rule added': argsWith({ rules: { allow: ['Bash(ls)', 'Bash(git status)'], ask: [], deny: [] } }),
    'a read folder added': argsWith({ addDirs: ['/work/a', '/work/b'] }),
    'a looser permission mode': argsWith({ persona: { permissionMode: 'bypass' } }),
  };
  for (const [what, next] of Object.entries(cases)) assert.equal(narrows(base, next), false, what);
});
