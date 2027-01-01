// The stand-in’s rooms for its tests (#2590): a room with the stand-in on, where the person asked for work 10 minutes
// before @alpha’s choice card, and a model whose answers the test scripts.

import { checkStandIn, setStandIn } from '../server/stand-in.mjs';
import { records } from '../server/stand-in-record.mjs';
import * as arrange from './arrange.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

export const MIN = 60_000;
/** The model’s judgment that nothing the person said bears on the wait. */
const NONE = { judgment: 'none', why: 'Nothing they said bears on the store.' };
export const HOUR = 60 * MIN;

/**
 * A room with the stand-in on, where the person asked for work 10 minutes before @alpha’s choice card. The model answers
 * what `answer` says; each ask it was given is kept.
 * @param {{ said?: string, answer?: (prompt: string) => any, on?: boolean, other?: boolean }} [o]
 */
export function room({
  said = 'Build the export, CSV first.',
  answer = () => ({ decision: 'answer', selected: ['b'], why: 'They chose speed before.', evidence: ['ship it'] }),
  on = true,
  other = false,
} = {}) {
  const f = setup();
  const prompts = /** @type {string[]} */ ([]);
  const efforts = /** @type {string[]} */ ([]);
  f.rt.adapters.models = /** @type {any} */ ({
    list: async () => ({ models: ['claude-opus-5-5', 'claude-haiku-5-5'] }),
    tries: {
      ask: async (/** @type {any[]} */ ...a) => {
        prompts.push(a[3].prompt);
        efforts.push(a[3].effort);
        const said = answer(a[3].prompt);
        // A scripted answer that judges nothing of the person’s words judges them as not bearing on the wait.
        return { text: JSON.stringify(Object.hasOwn(said, 'intent') ? said : { ...said, intent: NONE }) };
      },
    },
  });
  if (on) setStandIn(f.rt, f.t.id, true);
  const asked = arrange.post(f.rt, f.t.id, { kind: 'user', text: said });
  const block = {
    id: 'db',
    type: 'choice',
    version: 1,
    prompt: 'Which store?',
    fallback: 'Which store?',
    options: [
      { id: 'a', label: 'Postgres' },
      { id: 'b', label: 'SQLite' },
    ],
    ...(other ? { other: { label: 'Other' } } : {}),
  };
  const card = arrange.post(f.rt, f.t.id, { kind: 'block', sessionId: f.alpha.id, handle: 'alpha', turnId: 'turn_last', valid: true, block });
  const at = card.at; // the card’s own time, which its need is counted from
  arrange.setItem(f.rt, f.t.id, asked.id, { at: at - 10 * MIN });
  arrange.setSession(f.rt, f.alpha.id, { needs: { kind: 'block', itemId: card.id, text: 'Which store?' }, state: 'needs' });
  const item = () => f.rt.store.pending.item(f.t.id, card.id);
  const lines = () => f.rt.store.pending.items(f.t.id).filter((/** @type {any} */ x) => x.kind === 'system' && x.variant === 'stand-in');
  const inbox = () => f.rt.delivery.inbox(f.alpha.id);
  /** Another choice card, from `se`, waiting on the person since `since`. @param {any} se @param {string} prompt @param {number} since */
  const another = (se, prompt, since) => {
    const options = [{ id: 'b', label: 'CSV' }];
    const it = arrange.post(f.rt, f.t.id, {
      kind: 'block',
      sessionId: se.id,
      handle: se.handle,
      valid: true,
      block: { id: prompt, type: 'choice', version: 1, prompt, fallback: prompt, options },
    });
    arrange.setItem(f.rt, f.t.id, it.id, { at: since });
    arrange.setSession(f.rt, se.id, { needs: { kind: 'block', itemId: it.id, text: prompt }, state: 'needs' });
    return it;
  };
  return { ...f, card, asked, item, at, prompts, efforts, lines, inbox, another, records: () => records(f.rt) };
}

/** Runs a look, and waits for its asks and the turns they start. @param {any} rt @param {number} now */
export async function look(rt, now) {
  await Promise.all(checkStandIn(rt, now, { after: HOUR }));
  await settle(rt);
}
