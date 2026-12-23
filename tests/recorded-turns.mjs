// Recorded harness streams cut to one turn that only thinks, or whose only words are given (#2531), for the tests
// that drive each harness’s own mapper inside a turn (tests/thinking-only-turn.test.mjs, tests/blank-words-turn.test.mjs).
// Each is the recording’s own lines, in its order; only a line’s words are changed where a test needs other words,
// and a turn’s result says none where the recording went on to write.

import { readFileSync } from 'node:fs';
import { createAgyMapper } from '../server/adapters/antigravity-cli.mjs';
import { createStreamMapper } from '../server/adapters/claude-stream.mjs';
import { createCodexMapper } from '../server/adapters/codex.mjs';
import { createKiroMapper } from '../server/adapters/kiro-cli.mjs';

/** A recording’s lines. @param {string} name  its path under tests/fixtures */
const recorded = (name) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));

const claude = recorded('claude-code/thinking-subagent.jsonl');
const kiro = recorded('kiro-cli/block.jsonl');
const codexTurn = recorded('codex-app-server/turn.jsonl');
const codexReasoning = recorded('codex-app-server/resume-turn-after-failure.jsonl').filter((l) => l.params?.item?.type === 'reasoning');
const agy = recorded('antigravity-cli/first.jsonl');

/** A copy of a recorded line with `change` made to it. @param {any} line @param {(l: any) => void} change */
function changed(line, change) {
  const copy = structuredClone(line);
  change(copy);
  return copy;
}

/** Claude Code’s result line, saying `text` as the turn’s reply. @param {string} text */
const claudeResult = (text) =>
  changed(
    claude.find((l) => l.type === 'result'),
    (l) => {
      l.result = text;
    },
  );

/** One harness’s turn: its mapper, made with the turn’s context, fed the lines. @param {any} make @param {any[]} lines */
const fed = (make, lines) => (/** @type {any} */ ctx) => {
  const mapper = make(ctx);
  for (const l of lines) mapper.push(l);
};

/**
 * A turn that only thinks, on each harness’s path for a thought. Antigravity streams none: its thinking is a state on
 * the ring only (antigravity-cli.mjs). Codex’s recorded reasoning has no summary, which shows no thought, so it’s
 * given one.
 */
export const thinksOnly = {
  // Claude Code with partial messages: a thinking block streamed as deltas, its whole message, and the block’s end.
  'Claude Code, streamed': fed(createStreamMapper, [...claude.slice(0, 26), claudeResult('')]),
  // A whole assistant message that only thinks, with no deltas before it.
  'Claude Code, a whole message': fed(createStreamMapper, [
    ...claude.slice(0, 2),
    claude.find((l) => l.type === 'assistant' && l.message.content.every((/** @type {any} */ b) => b.type === 'thinking')),
    claudeResult(''),
  ]),
  Kiro: fed(createKiroMapper, [...kiro.slice(0, kiro.findLastIndex((l) => l.data?.update?.sessionUpdate === 'agent_thought_chunk') + 1), kiro.at(-1)]),
  Codex: fed(createCodexMapper, [
    codexReasoning[0],
    changed(codexReasoning[1], (l) => {
      l.params.item.summary = ['Nothing here is mine to do; the report is still running.'];
    }),
    codexTurn.at(-1),
  ]),
};

/** The first recorded line that `is`, with its words changed to `text` by `set`. */
const say = (/** @type {any[]} */ lines, /** @type {(l: any) => boolean} */ is, /** @type {(l: any) => void} */ set) => changed(lines.find(is), set);

/** A turn whose only words are `text`, on each harness’s path for a reply’s words. @type {Record<string, (text: string) => (ctx: any) => void>} */
export const writesOnly = {
  Antigravity: (text) =>
    fed(createAgyMapper, [
      ...agy.filter((l) => l.step_update?.step_type !== 'agent_response' && l.event !== 'result'),
      say(
        agy,
        (l) => l.step_update?.step_type === 'agent_response',
        (l) => {
          l.step_update.text_delta = text;
        },
      ),
      agy.at(-1),
    ]),
  // The recording’s last message, one text block, streamed as one delta of these words.
  'Claude Code': (text) => {
    const start = claude.findLastIndex((l) => l.event?.type === 'message_start');
    const block = claude.slice(start).filter((l) => l.type === 'stream_event' && l.event.delta?.type !== 'text_delta');
    const delta = say(
      claude,
      (l) => l.event?.delta?.type === 'text_delta',
      (l) => {
        l.event.delta.text = text;
      },
    );
    const at = block.findIndex((l) => l.event.type === 'content_block_stop');
    return fed(createStreamMapper, [...block.slice(0, at), delta, ...block.slice(at), claudeResult(text)]);
  },
  Kiro: (text) =>
    fed(createKiroMapper, [
      ...kiro.slice(
        0,
        kiro.findIndex((l) => l.data?.update?.sessionUpdate === 'agent_thought_chunk'),
      ),
      say(
        kiro,
        (l) => l.data?.update?.sessionUpdate === 'agent_message_chunk',
        (l) => {
          l.data.update.content.text = text;
        },
      ),
      kiro.at(-1),
    ]),
  // Codex streams a message’s deltas, and completes it with its whole text.
  Codex: (text) =>
    fed(createCodexMapper, [
      ...codexTurn.filter((l) => l.method === 'turn/started' || (l.method === 'item/started' && l.params.item.type === 'agentMessage')),
      say(
        codexTurn,
        (l) => l.method === 'item/agentMessage/delta',
        (l) => {
          l.params.delta = text;
        },
      ),
      say(
        codexTurn,
        (l) => l.method === 'item/completed' && l.params.item.type === 'agentMessage',
        (l) => {
          l.params.item.text = text;
        },
      ),
      codexTurn.at(-1),
    ]),
};
