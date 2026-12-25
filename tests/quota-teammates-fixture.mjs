// The room #2653’s tests share: @alpha and @gamma on one harness, @beta on another, so @beta’s quota running out leaves
// its teammates able to work, as when Codex ran out in #2630’s room and the others didn’t.

import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { withQuota } from '../server/harness-failure.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { ScriptedAdapter, settle } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

export const HOUR = 3_600_000;

/** A refusal its adapter marked as quota (server/harness-failure.mjs). @param {number | null} until */
export const refused = (until) => async () => {
  throw withQuota(new Error('You’ve hit your usage limit.'), { until });
};

/**
 * @alpha on one harness and @beta on another, so @beta’s quota running out leaves @alpha able to work, as when Codex ran
 * out in #2630’s room and the others didn’t.
 */
export function room() {
  const store = new Store(null);
  const mine = new ScriptedAdapter();
  const other = new ScriptedAdapter();
  other.name = 'other';
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(mine).register(other),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  mine.rt = rt;
  other.rt = rt;
  store.emit('project', { id: 'p1', name: 'P', folder: tempDir('pb-project-') });
  const a = rt.createPersona({ handle: 'alpha', backend: 'other' });
  const b = rt.createPersona({ handle: 'beta' });
  const g = rt.createPersona({ handle: 'gamma', backend: 'other' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [a.id, b.id, g.id] });
  const [alpha, beta, gamma] = arrange.sessionsIn(rt, t.id);
  return { store, rt, mine, other, t, alpha, beta, gamma };
}

/** @param {ReturnType<typeof room>} f @param {string} variant */
export const linesOf = (f, variant) => f.store.items(f.t.id).filter((i) => i.kind === 'system' && i.variant === variant);

/** @alpha hands @beta a part, and @beta’s turn on it is refused for quota until `until`. @param {number | null} until */
export async function outWithPart(until) {
  const f = room();
  f.mine.next.push(refused(until));
  f.rt.delivery.send({
    sessionId: f.beta.id,
    threadId: f.t.id,
    source: 'mention',
    text: '@beta take part 3: move the parser’s comments into designs/',
    from: 'alpha',
  });
  await settle(f.rt);
  return f;
}

/** Whom the line reached. @param {ReturnType<typeof room>} f @param {any} line */
export const reached = (f, line) => ['alpha', 'beta', 'gamma'].filter((h) => (f.store.state.inbox[f[h].id] ?? []).some((e) => e.itemId === line.id));
/** A second conversation with alpha and beta, and their sessions there. @param {ReturnType<typeof room>} f */
export function secondRoom(f) {
  const ids = [f.alpha.personaId, f.beta.personaId];
  const u = f.rt.createThread({ projectId: 'p1', title: 'U', personaIds: ids });
  const [alphaU, betaU] = arrange.sessionsIn(f.rt, u.id);
  return { u, alphaU, betaU };
}

/** beta’s turn in the first conversation, which a check started, is refused for quota. @param {ReturnType<typeof room>} f */
export async function refusedOnCheck(f) {
  f.mine.next.push(refused(Date.now() + HOUR));
  f.rt.delivery.send({ sessionId: f.beta.id, threadId: f.t.id, source: 'check', text: 'CI finished.' });
  await settle(f.rt);
}
export const linesIn = (/** @type {any} */ f, /** @type {string} */ id) => f.store.items(id).filter((/** @type {any} */ i) => i.variant === 'quota-out');
