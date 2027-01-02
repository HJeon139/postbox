// The prompt surface: every text Postbox puts in front of an agent, rendered as Markdown files, so a reviewer or a
// scanner reads what agents read rather than the code that builds it (designs/architecture/prompt-review.md, “What the
// render writes”). Pure apart from writing, and deterministic, so two renders diff to exactly what changed.
//
//   node tools/prompt-surface.mjs <folder>

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agyRules } from '../server/adapters/antigravity-cli.mjs';
import { agentGuide, formatMessage, offText, turnFacts } from '../server/adapters/guide.mjs';
import { KIRO_TOOL_RULES } from '../server/adapters/kiro-cli.mjs';
import { TOOL_RULES, toolsOff } from '../server/adapters/setup.mjs';
import { TOOL_DEFS } from '../server/mcp.mjs';
import { BOILERPLATES, DEMO_PERSONAS } from '../server/seed.mjs';
import { turnFiles } from '../server/turn-files.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Postbox’s own plugin, relative to the repo. */
const PLUGIN = 'agent-plugin';
/** The rules a backend turns tools off with; null for one that can’t (Codex, Antigravity). */
const RULES_OF = { 'claude-code': TOOL_RULES, 'kiro-cli': KIRO_TOOL_RULES, codex: null, 'antigravity-cli': null };

/** A boilerplate as the persona it seeds: its handle is its name, lowercased. */
const asPersona = (b) => ({
  ...b,
  handle:
    b.handle ??
    String(b.name)
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, ''),
});

/** A persona’s own part of its guide, as the agent reads it. */
function personaText(p) {
  const rules = RULES_OF[p.backend ?? 'claude-code'] ?? null;
  return [
    `# @${p.handle}${p.backend ? ` (${p.backend})` : ''}`,
    p.description ? `Your role: ${p.description}` : '',
    p.instructions ? `The person’s instructions for you:\n${p.instructions}` : '',
    offText(toolsOff(p, rules)),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Every MCP tool, with what the agent reads about it and each argument. */
function toolsText() {
  const argLines = (schema, at = '') =>
    Object.entries(schema?.properties ?? {}).flatMap(([k, v]) => [
      ...(v?.description ? [`- \`${at}${k}\`: ${v.description}`] : []),
      ...argLines(v, `${at}${k}.`),
      ...argLines(v?.items, `${at}${k}[].`),
    ]);
  return ['# Postbox MCP tools', ...TOOL_DEFS.map((t) => [`## ${t.name}`, t.description, ...argLines(t.inputSchema)].join('\n\n'))].join('\n\n');
}

/** Markdown files under a folder, relative to the repo, skipping vendored and installed code. */
function markdownUnder(dir, names) {
  const out = [];
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (['node_modules', 'vendor', '.git'].includes(e.name)) continue;
    const rel = join(dir, e.name);
    if (e.isDirectory()) out.push(...markdownUnder(rel, names));
    else if (names(e.name)) out.push(rel);
  }
  return out;
}

/** Runs `fn` with a temporary directory laid out as a git repository, removed when done. @param {(repo: string) => void} fn */
function withGitRepo(fn) {
  const repo = mkdtempSync(join(tmpdir(), 'pb-surface-repo-'));
  try {
    mkdirSync(join(repo, '.git', 'objects'), { recursive: true });
    mkdirSync(join(repo, '.git', 'refs'), { recursive: true });
    writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    fn(repo);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

/** A room that keeps three files, as a turn there names them (#2987). */
function roomFiles() {
  const assets = Object.fromEntries(
    ['plan.md', 'notes.md', 'brief.md'].map((name, i) => {
      const id = `as_sample0${i}`;
      return [id, { id, room: 'th_room', name, head: 1, versions: [{ v: 1, sha256: 'sample', at: i }] }];
    }),
  );
  const ids = Object.fromEntries(Object.keys(assets).map((id) => [id, true]));
  return turnFiles({ threads: {}, assets, assetRooms: { th_room: { ids } } }, 'th_room');
}

/** Renders the turn-facts variants under `scan/`: default, in a room that keeps files, and a shell agent in a repository with and without headroom. */
function renderTurnFacts(write) {
  // What changes during a room goes in each turn’s message, not the system prompt (#515).
  write(
    'scan/turn-facts.md',
    turnFacts({
      persona: { handle: 'agent', tools: [] },
      handles: ['agent', 'reviewer'],
      room: [{ handle: 'reviewer', role: 'Reviews' }],
      brief: 'You were asked in.',
      jobsWake: true,
      roomFiles: roomFiles(),
    }),
  );
  withGitRepo((repo) => {
    const repoAgent = {
      persona: { handle: 'agent', backend: 'claude-code', tools: ['shell'] },
      handles: ['agent', 'reviewer'],
      room: [{ handle: 'reviewer', role: 'Reviews' }],
      project: { name: 'P', folder: repo },
      brief: 'You were asked in.',
      jobsWake: true,
    };
    write('scan/turn-facts-repo.md', turnFacts(repoAgent));
    write(
      'scan/turn-facts-repo-headroom.md',
      turnFacts({
        ...repoAgent,
        headroom: '- Claude Code: 5 h 40% used, resets in 3 h (read 5 min ago)\n- Codex: no usage reading',
      }),
    );
  });
}

export function render(out) {
  if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} isn’t empty. Give an empty or new folder.`);
  mkdirSync(join(out, 'scan', 'personas'), { recursive: true });
  mkdirSync(join(out, 'agents'), { recursive: true });
  const write = (rel, text) => writeFileSync(join(out, rel), `${text.trim()}\n`);
  const agent = { handle: 'agent', tools: Object.keys(TOOL_RULES) };
  const guide = agentGuide({ persona: agent, jobsWake: true });
  write('scan/guide.md', guide);
  renderTurnFacts(write);
  write(
    'scan/queued-messages.md',
    formatMessage({
      messages: [
        { kind: 'agent', from: '@reviewer', text: 'Review the latest revision.', at: 0 },
        { kind: 'user', text: 'Keep the change focused.', at: 1000 },
      ],
    }),
  );
  // As agy runs from 1.4.7, with the PreToolUse hook (#370), and as it runs without it.
  const agyGuide = agentGuide({ persona: agent, handles: ['agent'], toolRules: null, setup: false });
  write('scan/agy-rules.md', agyRules({ persona: agent, guide: agyGuide, hooked: true }));
  write('scan/agy-rules-no-hook.md', agyRules({ persona: agent, guide: agyGuide }));
  write('scan/mcp-tools.md', toolsText());
  const personas = [...DEMO_PERSONAS.map((p) => ['demo', p]), ...BOILERPLATES.map((b) => ['boilerplate', asPersona(b)])];
  for (const [source, p] of personas) {
    const backend = p.backend ?? 'claude-code';
    write(join('scan', 'personas', `${source}-${p.handle}.md`), personaText(p));
    write(
      join('agents', `${source}-${p.handle}.md`),
      // The system prompt, then what each turn’s message adds about the room (#515).
      [
        agentGuide({ persona: p, session: { backend }, jobsWake: backend === 'claude-code' }),
        turnFacts({ persona: p, handles: [p.handle], session: { backend }, toolRules: RULES_OF[backend] ?? null, jobsWake: backend === 'claude-code' }),
      ].join('\n\n'),
    );
  }
  const copy = (rel, to) => {
    mkdirSync(dirname(join(out, to)), { recursive: true });
    cpSync(join(ROOT, rel), join(out, to));
  };
  // The skills every agent here loads, and what they link to (server/adapters/agent-plugin.mjs).
  for (const rel of markdownUnder(PLUGIN, (n) => n.endsWith('.md')).sort()) copy(rel, join('scan', 'agent-plugin', relative(PLUGIN, rel)));
  const repo = markdownUnder('.', (n) => n === 'AGENTS.md' || n === 'CLAUDE.md' || n === 'SKILL.md').filter((rel) => !rel.startsWith(PLUGIN));
  for (const rel of repo.sort()) copy(rel, join('scan', 'repo', rel));
  return relative(ROOT, out) || out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) {
    console.error('Usage: node tools/prompt-surface.mjs <empty folder>');
    process.exit(2);
  }
  console.log(`Rendered the prompt surface to ${render(out)}.`);
}
