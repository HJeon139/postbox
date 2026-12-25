// What an agent that can start a temporary one reads of each harness’s quota as it chooses one (#2634).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';
import { headroomFor, headroomText } from '../server/child-headroom.mjs';
import { AGENT_TOOL_DEFS } from '../shared/mcp-tools-agents.mjs';

const NOW = Date.UTC(2026, 11, 24, 22, 0);
const H = 3_600_000;

/** The quota records as Postbox keeps them (quota-usage.mjs), one per place. */
const QUOTA = {
  'claude-code': {
    status: 'ok',
    seenAt: NOW - 5 * 60_000,
    windows: [
      { name: '5 h', used: 0.4, resetsAt: NOW + 3 * H },
      { name: '7 d', used: 0.65, resetsAt: NOW + 50 * H },
    ],
  },
  codex: { status: 'out', seenAt: NOW - 2 * H, windows: [{ name: '7 d', used: 1, resetsAt: NOW + 30 * 60_000 }] },
  'antigravity-cli': {
    status: 'ok',
    seenAt: NOW - 60_000,
    windows: [
      { name: '7 d', used: 0.28, resetsAt: NOW + 100 * H },
      { name: '7 d', used: 0.9, resetsAt: NOW - H, limit: 'Claude Models', limitName: 'Claude Models' },
    ],
  },
};

/** A runtime with only what headroomFor reads: the quotas, and which harnesses run here. */
const rtWith = (/** @type {any} */ quota, here = ['claude-code', 'codex', 'kiro-cli', 'antigravity-cli']) => ({
  s: { quota },
  adapters: { runsHere: (/** @type {string} */ b) => here.includes(b) },
});

const persona = { handle: 'dev', backend: 'claude-code', tools: ['shell'] };

test('#2634 each harness an agent can name shows its share used and when each window resets, as it last reported', () => {
  const text = headroomFor(rtWith(QUOTA), persona, NOW);
  assert.match(text, /Claude Code: 5 h 40% used, resets in 3 h; 7 d 65% used, resets in 2 d \(read 5 min ago\)/);
  assert.match(text, /Codex: out\. 7 d 100% used, resets in 30 min \(read 2 h ago\)/);
  // Only its own pool: a harness tests its own model, so Antigravity’s Claude pool isn’t offered.
  assert.match(text, /Antigravity CLI: 7 d 28% used, resets in 4 d \(read 1 min ago\)/);
  assert.doesNotMatch(text, /Claude Models/);
  assert.match(text, /Kiro CLI: no usage reading/);
});

test('#2634 the headroom names no cap Postbox doesn’t know and no harness the agent can’t name', () => {
  const text = headroomFor(rtWith(QUOTA, ['claude-code', 'antigravity-cli']), persona, NOW);
  assert.doesNotMatch(text, /Codex|Kiro/);
  assert.doesNotMatch(text, /\bcap\b|of \d+%/i);
});

test('#2634 a place signed in to another’s account shows that account’s figures', () => {
  const quota = { ...QUOTA, 'claude-code@h1': { as: 'claude-code' } };
  const rt = { s: { quota }, adapters: { runsHere: () => false }, placement: { placement: () => ({}) } };
  const text = headroomFor(rt, { ...persona, remote: { hostId: 'h1' } }, NOW);
  assert.match(text, /Claude Code: 5 h 40% used/);
});

test('#2634 a window past its reset says so, since its figure no longer holds', () => {
  const report = { status: 'ok', seenAt: NOW - 2 * H, windows: [{ name: '5 h', used: 0.9, resetsAt: NOW - H }] };
  assert.equal(headroomText([{ backend: 'codex', report }], NOW), '- Codex: 5 h 90% used, reset since (read 2 h ago)');
});

test('#2634 a full pool of another vendor’s models doesn’t mark its harness out while its own has room', () => {
  const report = {
    status: 'out',
    seenAt: NOW,
    windows: [
      { name: '7 d', used: 0.28, resetsAt: NOW + 100 * H },
      { name: '7 d', used: 1, resetsAt: NOW + H, limit: 'Claude Models', limitName: 'Claude Models' },
    ],
  };
  assert.doesNotMatch(headroomText([{ backend: 'antigravity-cli', report }], NOW), /out/);
  // Its own window used up is out, whatever the status.
  const full = { ...report, status: 'ok', windows: [{ name: '7 d', used: 1, resetsAt: NOW + H }] };
  assert.match(headroomText([{ backend: 'antigravity-cli', report: full }], NOW), /: out\. 7 d 100% used/);
});

test('#2634 a full window that has reset since its reading doesn’t mark its harness out', () => {
  const report = { status: 'out', seenAt: NOW - 8 * H, windows: [{ name: '5 h', used: 1, resetsAt: NOW - 3 * H }] };
  assert.equal(headroomText([{ backend: 'codex', report }], NOW), '- Codex: 5 h 100% used, reset since (read 8 h ago)');
});

test('#2634 each window’s reading is aged by its own time, as a sparse update leaves older ones with theirs', () => {
  const report = {
    status: 'ok',
    seenAt: NOW - 60_000,
    windows: [
      { name: '5 h', used: 0.2, resetsAt: NOW + 3 * H, seenAt: NOW - 60_000 },
      { name: '7 d', used: 0.7, resetsAt: NOW + 100 * H, seenAt: NOW - 72 * H },
    ],
  };
  assert.equal(
    headroomText([{ backend: 'codex', report }], NOW),
    '- Codex: 5 h 20% used, resets in 3 h, read 1 min ago; 7 d 70% used, resets in 4 d, read 3 d ago',
  );
});

test('#2634 an agent that can name only its own harness gets no headroom, having no choice to make', () => {
  assert.equal(headroomFor(rtWith(QUOTA, ['claude-code']), persona, NOW), '');
  const facts = turnFacts({ persona, handles: ['dev'], headroom: '', setup: false });
  assert.doesNotMatch(facts, /Choose by headroom/);
});

test('#2634 no reading at all still lists the harnesses, each saying it has none', () => {
  assert.equal(headroomText([{ backend: 'codex', report: null }], NOW), '- Codex: no usage reading');
});

test('#2634 each turn tells an agent to choose a helper’s harness by headroom, naming no model id', () => {
  const headroom = headroomFor(rtWith(QUOTA), persona, NOW);
  // Without the session’s own line, which names the agent’s own model.
  const facts = turnFacts({ persona, handles: ['dev'], headroom, setup: false });
  assert.match(facts, /A temporary agent runs on your harness unless you name another in harness\. Choose by headroom:/);
  assert.ok(facts.includes(headroom), 'the headroom lines reach the turn');
  assert.doesNotMatch(facts, /\b(claude|gpt|gemini|haiku|sonnet|opus|luna|terra)-[\w.]+/i, 'no model id');
  assert.doesNotMatch(facts, /prefer (Claude|Codex|Kiro|Antigravity|Gemini)/i, 'no harness preference');
  // A temporary agent starts none, so it reads none of it.
  assert.doesNotMatch(turnFacts({ persona: { ...persona, child: { by: 'se_1' } }, handles: ['dev'], headroom }), /headroom/);
});

test('#2634 the size rule is in each turn of an agent that can start one, with or without a choice of harness, and not in the tool', () => {
  // In the #2630 rerun, with the rule only in model’s description, Claude started 8 helpers and none on small.
  const SIZE = /Size each one by its task: model: "small" to read, find, list or check; a strong one to reason or design\./;
  assert.match(turnFacts({ persona, handles: ['dev'], headroom: headroomFor(rtWith(QUOTA), persona, NOW), setup: false }), SIZE);
  assert.match(turnFacts({ persona, handles: ['dev'], headroom: '', setup: false }), SIZE, 'with only its own harness too');
  // Left out where no helper can be started, as the headroom is: a temporary agent, and an agent Postbox scripts.
  assert.doesNotMatch(turnFacts({ persona: { ...persona, child: { by: 'se_1' } }, handles: ['dev'], setup: false }), SIZE);
  assert.doesNotMatch(turnFacts({ persona: { ...persona, backend: 'mock' }, handles: ['dev'], setup: false }), SIZE);
  const props = /** @type {any} */ (AGENT_TOOL_DEFS.find((t) => t.name === 'start_agent')?.inputSchema.properties);
  assert.equal(props.harness.description, 'By headroom, else yours.');
  assert.equal(props.model.description, 'Default: yours, or its harness’s.', 'said once, in the turn');
});
