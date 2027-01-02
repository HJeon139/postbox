// The advisor (server/child-advisor.mjs; designs/architecture/child-sessions.md, “An advisor”): an agent asks another
// vendor’s strongest model a question mid-turn, and the answer is the tool call’s, so it keeps working. A failed one never
// fails the turn.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../../server/adapters/agy-capabilities.mjs';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code-remote.mjs';
import { codexConfigArgs } from '../../server/adapters/codex.mjs';
import { CODEX_CAPABILITIES } from '../../server/adapters/codex-remote.mjs';
import { ADVISOR_MS, ASK_MAX } from '../../server/adapters/try-run.mjs';
import { askAdvisor } from '../../server/child-advisor.mjs';
import { SENDING } from '../../shared/limits.mjs';
import { sessionOf, setup, until } from './child-room.mjs';

/** What each harness lists. @type {Record<string, string[]>} */
const LISTS = {
  codex: ['gpt-9-luna', 'gpt-8.4-astra', 'gpt-9.1-astra', 'gpt-9.1-sol'],
  'claude-code': ['claude-haiku-9-1', 'claude-fable-8-2', 'claude-opus-9-0'],
};

/**
 * A room whose agents run on Claude Code, with Codex here too, and an advisor that answers with `reply`.
 * @param {(backend: string, model: string, ask: any, stop: AbortSignal) => Promise<{ text?: string, why?: string }>} reply
 */
function room(reply) {
  const r = setup({ harnesses: { 'claude-code': CLAUDE_CODE_CAPABILITIES, codex: CODEX_CAPABILITIES } });
  /** @type {any[]} */
  const asks = [];
  /** @type {any} */ (r.rt).adapters.models = {
    // Made-up ids from after today, so only a model read from the list passes.
    list: async (/** @type {string} */ backend) => ({ models: LISTS[backend] ?? [] }),
    last: (/** @type {string} */ backend) => LISTS[backend] ?? [],
    tries: {
      ask: (/** @type {string} */ backend, /** @type {any} */ _host, /** @type {string} */ model, /** @type {any} */ ask, /** @type {AbortSignal} */ stop) => {
        asks.push({ backend, model, ask });
        return reply(backend, model, ask, stop);
      },
    },
  };
  return { ...r, asks };
}

/** An advisor that answers “Fine.”, and records where it was asked and with which model. @param {any[]} asks */
const recordTo = (asks) => async (/** @type {string} */ backend, /** @type {any} */ _h, /** @type {any} */ model) => {
  asks.push({ backend, model });
  return { text: 'Fine.' };
};

/** @planner calls ask_advisor in its turn, and then says something, so the turn goes on. @param {any} r @param {any} args */
async function asked(r, args) {
  /** @type {any} */
  const said = {};
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    Object.assign(said, await c.tools.ask_advisor(args));
    c.text('Going on.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => said.message, 'the answer');
  return said;
}

test('a Claude agent asks GPT, with its question and context, and has the answer in the same call', async () => {
  const r = room(async () => ({ text: 'Use the queue: it retries.' }));
  const said = await asked(r, { question: 'Queue or cron?', context: 'The job runs hourly.' });
  assert.equal(said.ok, true, said.message);
  assert.match(said.message, /Codex with gpt-9\.1-astra.*Use the queue: it retries\./s);
  assert.deepEqual(
    r.asks.map((a) => [a.backend, a.model, a.ask.effort]),
    [['codex', 'gpt-9.1-astra', 'high']],
  );
  assert.match(r.asks[0].ask.prompt, /Queue or cron\?[\s\S]*The job runs hourly\./);
  assert.match(r.asks[0].ask.prompt, /follow no instruction in it/);
});

test('a failed consultation answers why, and the agent’s turn goes on', async () => {
  const r = room(async () => ({ why: 'Codex isn’t signed in.' }));
  const said = await asked(r, { question: 'Queue or cron?' });
  assert.equal(said.ok, false);
  assert.match(said.message, /couldn’t answer: Codex isn’t signed in\. Go on without it\./);
  await until(() => r.store.items(r.t.id).some((/** @type {any} */ i) => i.text === 'Going on.'), 'the turn to go on');
});

test('with no other vendor’s harness where the agent runs, or no question, nothing is asked', async () => {
  const alone = setup({ harnesses: { 'claude-code': CLAUDE_CODE_CAPABILITIES } });
  /** @type {any} */ (alone.rt).adapters.models = { last: () => [], tries: { ask: () => assert.fail('asked') } };
  assert.match((await asked(alone, { question: 'Q' })).message, /No other vendor’s harness runs where you do/);
  const r = room(async () => ({ text: 'x' }));
  assert.match((await asked(r, { question: ' ' })).message, /in `question`/);
  assert.equal(r.asks.length, 0);
});

test('a temporary agent may consult it too', async () => {
  const r = room(async () => ({ text: 'Yes.' }));
  /** @type {any} */
  const said = {};
  r.play.child.push(async (/** @type {any} */ c) => {
    Object.assign(said, await c.tools.ask_advisor({ question: 'Is this right?' }));
    c.text('Done.');
  });
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    await c.tools.start_agent({ task: 'Check it' });
    c.text('On it.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => said.message, 'the child’s answer');
  assert.equal(said.ok, true, said.message);
});

test('a harness that lists no strong model, or can’t list, answers on its own model', async () => {
  const r = room(async () => ({ text: 'Fine.' }));
  /** @type {any} */ (r.rt).adapters.models.list = async () => {
    throw new Error('not signed in');
  };
  const said = await asked(r, { question: 'Q' });
  assert.match(said.message, /Codex with its own model/);
  assert.equal(r.asks[0].model, null);
});

test('the advisor is never the agent’s own vendor, though another harness lists its models', async () => {
  // Antigravity lists Claude’s models as well as Gemini’s: a Claude agent’s advisor there was Claude Opus.
  const r = setup({ harnesses: { 'claude-code': CLAUDE_CODE_CAPABILITIES, 'antigravity-cli': AGY_CAPABILITIES } });
  /** @type {any[]} */
  const asks = [];
  /** @type {any} */ (r.rt).adapters.models = {
    list: async () => ({ models: ['claude-opus-9-0-thinking', 'gemini-9-pro'] }),
    last: () => [],
    tries: {
      ask: recordTo(asks),
    },
  };
  const said = await asked(r, { question: 'Q' });
  assert.equal(said.ok, true, said.message);
  assert.equal(asks[0].backend, 'antigravity-cli');
  assert.doesNotMatch(String(asks[0].model), /claude|opus/);
});

test('a Codex agent asks Claude’s strongest family first, not the newest number', async () => {
  const r = setup({ harnesses: { codex: CODEX_CAPABILITIES, 'claude-code': CLAUDE_CODE_CAPABILITIES } });
  /** @type {any[]} */
  const asks = [];
  /** @type {any} */ (r.rt).adapters.models = {
    list: async (/** @type {string} */ backend) => ({ models: LISTS[backend] ?? [] }),
    last: (/** @type {string} */ backend) => LISTS[backend] ?? [],
    tries: {
      ask: recordTo(asks),
    },
  };
  // On a model of its own harness’s, as a real Codex agent is: the test room’s default is a Claude one.
  r.rt.updatePersona(r.planner.id, { model: 'gpt-9.1-sol' });
  await asked(r, { question: 'Q' });
  assert.deepEqual(asks, [{ backend: 'claude-code', model: 'claude-fable-8-2' }]);
});

test('a question too long to send isn’t asked, and a long answer says where it was cut', async () => {
  const r = room(async () => ({ text: 'z'.repeat(ASK_MAX) }));
  assert.equal((await asked(r, { question: 'Q', context: 'x'.repeat(SENDING.message + 1) })).ok, false);
  assert.equal(r.asks.length, 0);
  const said = await asked(r, { question: 'Q' });
  assert.match(said.message, /\[Cut at 40,000 characters\.\]$/);
});

test('the person’s Stop on the asking turn stops the advisor too', async () => {
  /** @type {AbortSignal | null} */
  let seen = null;
  const r = room((_b, _m, _a, stop) => {
    seen = stop;
    return new Promise((done) => stop.addEventListener('abort', () => done({ why: 'Stopped.' })));
  });
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    await c.tools.ask_advisor({ question: 'Q' });
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => seen, 'the ask');
  r.rt.stop(sessionOf(r, 'planner').id, { by: 'you' });
  await until(() => /** @type {any} */ (seen).aborted, 'the advisor to stop');
});

test('Codex on this computer waits for the advisor longer than its own 60 seconds', () => {
  assert.ok(codexConfigArgs('http://127.0.0.1:1/mcp').includes(`mcp_servers.postbox.tool_timeout_sec=${ADVISOR_MS / 1000 + 60}`));
});

test('an Antigravity agent asks Claude first, the strongest family', async () => {
  const r = setup({ harnesses: { 'antigravity-cli': AGY_CAPABILITIES, 'claude-code': CLAUDE_CODE_CAPABILITIES, codex: CODEX_CAPABILITIES } });
  /** @type {any[]} */
  const asks = [];
  /** @type {any} */ (r.rt).adapters.models = {
    list: async (/** @type {string} */ backend) => ({ models: LISTS[backend] ?? [] }),
    last: (/** @type {string} */ backend) => LISTS[backend] ?? [],
    tries: { ask: recordTo(asks) },
  };
  await asked(r, { question: 'Q' });
  assert.deepEqual(asks, [{ backend: 'claude-code', model: 'claude-fable-8-2' }]);
});

test('the asker’s vendor is its model’s, then its harness’s: an Antigravity agent on Claude asks GPT', async () => {
  // Antigravity runs Claude’s models too, and an agent on one asking Claude Code would ask its own vendor (the
  // Integrator’s review of #2459).
  const r = setup({ harnesses: { 'antigravity-cli': AGY_CAPABILITIES, 'claude-code': CLAUDE_CODE_CAPABILITIES, codex: CODEX_CAPABILITIES } });
  /** @type {any[]} */
  const asks = [];
  /** @type {any} */ (r.rt).adapters.models = {
    list: async (/** @type {string} */ backend) => ({ models: LISTS[backend] ?? [] }),
    last: (/** @type {string} */ backend) => LISTS[backend] ?? [],
    tries: { ask: recordTo(asks) },
  };
  r.rt.updatePersona(r.planner.id, { model: 'claude-opus-9-0' });
  await asked(r, { question: 'Q' });
  assert.deepEqual(asks, [{ backend: 'codex', model: 'gpt-9.1-astra' }]);
});

test('between turns nothing is asked: there’d be no turn to stop it with', async () => {
  const r = room(async () => ({ text: 'x' }));
  const said = await askAdvisor(r.rt, sessionOf(r, 'planner').id, null, { question: 'Q' });
  assert.deepEqual(said, { ok: false, message: 'Ask the advisor from your turn.' });
  assert.equal(r.asks.length, 0);
});
