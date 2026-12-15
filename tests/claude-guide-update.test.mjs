// #2320: a resumed Claude session needs edited instructions and role without paying for unchanged turns.
import assert from 'node:assert/strict';
import test from 'node:test';
import { argsNow } from '../server/adapters/claude-admit.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { saveGuideRevision } from '../server/adapters/persona-guide.mjs';
import { idleProcess, lines } from './live-admission-room.mjs';
import { until } from './live-process-room.mjs';

function setup() {
  const sent = [];
  const adapter = new ClaudeCodeAdapter({ workRoot: '/work' });
  adapter.folderFor = async () => '/work';
  adapter.run = async (turn) => {
    sent.push(turn);
    if (!turn.resume) turn.ctx.saveState({ claudeSessionId: 'session' });
    return {};
  };
  const state = {};
  const saves = [];
  const ctx = {
    persona: { handle: 'agent', model: 'claude-sonnet-4-5', description: 'Original role', instructions: 'Original instruction', guideRevision: 0 },
    state,
    saveState: (patch) => {
      saves.push(patch);
      Object.assign(state, patch);
    },
    handles: ['agent'],
    project: null,
  };
  const deliver = () => adapter.deliver({}, { kind: 'user', text: 'Do the task.' }, ctx);
  return { sent, ctx, deliver, saves };
}

test('a changed role and instructions replace the old ones on the next resumed turn only', async () => {
  const { sent, ctx, deliver } = setup();
  await deliver();
  await deliver();
  assert.doesNotMatch(sent[1].prompt, /replaces.*instructions/i);
  ctx.persona = { ...ctx.persona, description: 'New role', instructions: 'New instruction', guideRevision: 1 };
  await deliver();
  assert.match(sent[2].prompt, /replace/i);
  assert.match(sent[2].prompt, /New role/);
  assert.match(sent[2].prompt, /New instruction/);
  await deliver();
  assert.doesNotMatch(sent[3].prompt, /New instruction/);
});

test('an existing session without a revision adds no instruction until the persona changes', async () => {
  const { sent, ctx, deliver } = setup();
  ctx.state.claudeSessionId = 'existing';
  await deliver();
  assert.doesNotMatch(sent[0].prompt, /Original instruction/);
  ctx.persona = { ...ctx.persona, instructions: 'Changed', guideRevision: 1 };
  await deliver();
  assert.match(sent[1].prompt, /Changed/);
});

test('a stopped turn does not record the changed guide as delivered', async () => {
  const { sent, ctx, deliver } = setup();
  await deliver();
  ctx.persona = { ...ctx.persona, instructions: 'Changed', guideRevision: 1 };
  const abort = new AbortController();
  abort.abort();
  ctx.signal = abort.signal;
  await deliver();
  assert.equal(ctx.state.claudeGuideRevision ?? 0, 0);
  ctx.signal = new AbortController().signal;
  await deliver();
  assert.match(sent.at(-1).prompt, /Changed/);
});

test('a saved fork does not cause a change to be repeated after its session exists', async () => {
  const { sent, ctx, deliver } = setup();
  ctx.state.claudeSessionId = 'session';
  ctx.state.fork = { claudeSessionId: 'source' };
  ctx.state.claudeGuideRevision = 1;
  ctx.persona = { ...ctx.persona, guideRevision: 1 };
  await deliver();
  assert.doesNotMatch(sent[0].prompt, /replac/i);
});

test('an admitted live process also receives a reverted role and instruction update', () => {
  const { ctx } = setup();
  ctx.state.claudeSessionId = 'session';
  ctx.state.claudeGuideRevision = 1;
  ctx.persona = { ...ctx.persona, guideRevision: 2 };
  const turn = argsNow({ workRoot: '/work', cwd: '/work', session: {}, message: { kind: 'user', text: 'Go' }, ctx });
  assert.match(turn.prompt, /replace/i);
  assert.match(turn.prompt, /Original instruction/);
});

test('an admitted live turn saves a reverted edit only after it completes', { timeout: 15000 }, async () => {
  const r = await idleProcess();
  r.rt.updatePersona(r.se.personaId, { instructions: 'Temporary instruction' });
  r.rt.updatePersona(r.se.personaId, { instructions: '' });
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'Continue.' });
  await until(() => lines(r.spawned[0]).length === 2, 'the existing process received the turn');
  assert.match(r.spawned[0].stdin, /role and instructions have changed/);
  assert.notEqual(r.store.state.sessions[r.se.id].backendState.claudeGuideRevision, 2);
  r.go();
  await until(() => r.store.state.sessions[r.se.id].backendState.claudeGuideRevision === 2, 'the completed turn saved its guide revision');
});

test('a failed delivery leaves the change pending for a retry', async () => {
  const { sent, ctx, deliver } = setup();
  await deliver();
  ctx.persona = { ...ctx.persona, instructions: 'Changed', guideRevision: 1 };
  const originalRun = ctx.state.claudeGuideRevision;
  const adapter = new ClaudeCodeAdapter({ workRoot: '/work' });
  adapter.folderFor = async () => '/work';
  adapter.run = async () => {
    throw new Error('failed');
  };
  await assert.rejects(adapter.deliver({}, { kind: 'user', text: 'Go' }, ctx), /failed/);
  assert.equal(ctx.state.claudeGuideRevision, originalRun);
  await deliver();
  assert.match(sent.at(-1).prompt, /Changed/);
});

test('a fresh session after a persona edit uses its system prompt without an extra update', async () => {
  const { sent, ctx, deliver } = setup();
  ctx.persona = { ...ctx.persona, guideRevision: 2 };
  await deliver();
  assert.doesNotMatch(sent[0].prompt, /replace/i);
  assert.equal(ctx.state.claudeGuideRevision, 2);
  await deliver();
  assert.doesNotMatch(sent[1].prompt, /replace/i);
});

test('clearing the role and instructions explicitly replaces their old values', async () => {
  const { sent, ctx, deliver } = setup();
  await deliver();
  ctx.persona = { ...ctx.persona, description: '', instructions: '', guideRevision: 1 };
  await deliver();
  assert.match(sent.at(-1).prompt, /Your role: \(none\)/);
  assert.match(sent.at(-1).prompt, /instructions for you:\n\(none\)/);
});

test('several edits before the next turn deliver only the latest role and instructions', async () => {
  const { sent, ctx, deliver } = setup();
  await deliver();
  ctx.persona = { ...ctx.persona, description: 'Latest role', instructions: 'Latest instruction', guideRevision: 3 };
  await deliver();
  assert.match(sent.at(-1).prompt, /Latest role/);
  assert.match(sent.at(-1).prompt, /Latest instruction/);
  assert.equal(ctx.state.claudeGuideRevision, 3);
});

test('a changed persona on a legacy fork is sent once to that fork', async () => {
  const { sent, ctx, deliver } = setup();
  ctx.state.fork = { claudeSessionId: 'source' };
  ctx.persona = { ...ctx.persona, instructions: 'Changed for the fork', guideRevision: 1 };
  await deliver();
  assert.match(sent[0].prompt, /Changed for the fork/);
  assert.equal(ctx.state.claudeGuideRevision, 1);
});

test('an unchanged legacy fork and unchanged turns add no replacement or revision writes', async () => {
  const { sent, ctx, deliver, saves } = setup();
  ctx.state.fork = { claudeSessionId: 'source' };
  await deliver();
  assert.doesNotMatch(sent[0].prompt, /replace/i);
  await deliver();
  assert.equal(saves.filter((patch) => 'claudeGuideRevision' in patch).length, 0);
});

// A command runs only when the prompt starts with it (#67), so the change waits for the next ordinary turn.
test('a slash command after an edit is sent bare, and the following turn has the replacement', async () => {
  const { sent, ctx } = setup();
  const adapter = new ClaudeCodeAdapter({ workRoot: '/work' });
  adapter.folderFor = async () => '/work';
  adapter.run = async (turn) => {
    sent.push(turn);
    return {};
  };
  ctx.state.claudeSessionId = 'session';
  ctx.persona = { ...ctx.persona, instructions: 'Changed', guideRevision: 1 };
  await adapter.deliver({}, { kind: 'user', text: '/compact', slash: true }, ctx);
  assert.equal(sent[0].prompt, '/compact');
  assert.equal(ctx.state.claudeGuideRevision ?? 0, 0);
  await adapter.deliver({}, { kind: 'user', text: 'Do the task.' }, ctx);
  assert.match(sent[1].prompt, /Changed/);
  assert.equal(ctx.state.claudeGuideRevision, 1);
});

// The runtime keeps a slash command out of a live process (live-admit.mjs, mayUse); the adapter holds the rule too.
test('the live path builds a slash command bare and records nothing for it', () => {
  const { ctx, saves } = setup();
  ctx.state.claudeSessionId = 'session';
  ctx.persona = { ...ctx.persona, instructions: 'Changed', guideRevision: 1 };
  const message = { kind: 'user', text: '/compact', slash: true };
  assert.equal(argsNow({ workRoot: '/work', cwd: '/work', session: {}, message, ctx }).prompt, '/compact');
  saveGuideRevision(ctx, message);
  assert.deepEqual(saves, []);
});
