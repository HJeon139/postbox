// A room where a review names its reviewers (#2221): its author, @critic and @perf, whose turns stay open until the test
// ends them, so each ask is one that was heard, and a verdict is given from the turn it was asked in.
import assert from 'node:assert/strict';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { plainTurn } from './plain-turn.mjs';
import { reviewIn } from './review-item.mjs';

export const BASE = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown' };
export const TEXT = ['# Plan', '', 'We index first.', 'Then we cache.', 'Last line.'].join('\n');
export const WHY = [{ line: 3, text: 'Why first?' }];
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** A Postbox whose every turn stays open until it’s ended by hand. @param {any} store @param {any} config */
export function heldTurns(store, config = {}) {
  /** Each turn as it begins: whose, and what it was given. @type {{ handle: string, message: any }[]} */
  const heard = [];
  /** The turns open now, by handle, and how each ends. @type {Map<string, (error?: Error) => void>} */
  const open = new Map();
  const deliver = async (/** @type {any} */ se, /** @type {any} */ message, /** @type {any} */ ctx) => {
    heard.push({ handle: se.handle, message });
    const error = await new Promise((end) => {
      open.set(se.handle, end);
      ctx.signal.addEventListener('abort', () => end(undefined), { once: true });
    });
    if (error) throw error;
    if (message.kind !== 'event' && !ctx.signal.aborted) await plainTurn(rt, se.id, message, 'On it.')(ctx);
  };
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({ name: 'mock', async folderFor() {}, fork() {}, deliver }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, ...config },
  });
  /** What rang the person. @type {string[]} */
  const rang = [];
  const notify = rt.threads.notify.bind(rt.threads);
  rt.threads.notify = (/** @type {any[]} */ ...args) => {
    if (args[0] === 'blocking') rang.push(`${args[2]}: ${args[3]}`);
    return notify(...args);
  };
  return { rt, heard, open, rang };
}

/**
 * @param {{ required?: string[], shown?: boolean, store?: any, config?: any, handles?: string[] }} [o]  required: whom the
 *   review names; shown: false, to show it yourself
 */
export function room({ required, shown = true, store = new Store(null), config = {}, handles = ['author', 'critic', 'perf'] } = {}) {
  const { rt, heard, open, rang } = heldTurns(store, config);
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: handles.map((handle) => rt.createPersona({ handle }).id) });
  const se = (/** @type {string} */ handle) => /** @type {any} */ (Object.values(store.pending.sessions())).find((s) => s.handle === handle && !s.retiredFork);
  const tools = (/** @type {string} */ handle) => rt.toolsFor(se(handle).id, arrange.liveTurn(rt, se(handle).id));
  const item = () => reviewIn(rt, t.id, 'plan', store.pending.items(t.id));
  const settle = async () => {
    for (let i = 0; i < 12; i++) await sleep(0);
  };
  const s = {
    ...authorActs(tools, item),
    rt,
    t,
    store,
    heard,
    rang,
    se,
    tools,
    item,
    settle,
    who: (/** @type {string} */ handle) => se(handle).personaId,
    /** A reviewer’s review, from its turn if it has one, which ends after. @param {string} handle @param {string} verdict @param {any[]} [comments] @param {any} [more] */
    async review(handle, verdict, comments = [], more = {}) {
      const r = await tools(handle).review_block({ blockId: 'plan', revision: item().revision ?? 1, verdict, comments, ...more });
      await s.end(handle);
      return r;
    },
    /** The turn of an agent ends, well or with an error. @param {string} handle @param {Error} [error] */
    async end(handle, error) {
      const end = open.get(handle);
      open.delete(handle);
      end?.(error);
      await settle();
    },
    you: personSends(rt, t.id, item),
    /** The asks to review each agent’s turns began with, by handle. */
    asks: () => Object.fromEntries(handles.slice(1).map((h) => [h, heard.filter((x) => x.handle === h && x.message.event?.action === 'rereview').length])),
    /** What the author’s turns began with, of a kind of event. @param {string} action @returns {any[]} */
    told: (action) => heard.filter((x) => x.handle === 'author' && x.message.event?.action === action).map((x) => x.message),
    need: () => se('author').needs ?? null,
    /** Ends every turn, so a test leaves none running. */
    async done() {
      await settle();
      while (open.size) for (const h of [...open.keys()]) await s.end(h);
    },
    live: () => arrange.liveTurns(rt),
  };
  if (shown) {
    const r = s.show(required ? { required } : {});
    assert.equal(r.ok, true, r.message);
  }
  return s;
}

/** The person’s send, as their page makes it. @param {any} rt @param {string} threadId @param {() => any} item */
const personSends =
  (rt, threadId, item) =>
  (/** @type {string} */ verdict, /** @type {any[]} */ comments = [], /** @type {{ person?: string, settles?: any[] }} */ { person, settles } = {}) =>
    rt.act(
      threadId,
      item().id,
      'submit',
      { verdict, comments, settles: settles ?? addressedOf(item()) },
      item().revision ?? 1,
      person ? { id: person, keep() {} } : undefined,
    );

/** What the review’s author does: show it, revise it, or handle comments in place. @param {(handle: string) => any} tools @param {() => any} item */
function authorActs(tools, item) {
  const acts = {
    show: (/** @type {any} */ block = {}) => tools('author').show_block({ block: { ...BASE, content: TEXT, ...block } }),
    async update(/** @type {any} */ change) {
      const { content, threads } = item().block;
      const r = await tools('author').update_block({ block: { ...BASE, content, ...(threads ? { threads } : {}), ...change } });
      assert.equal(r.ok, true, r.message);
      return r;
    },
    revise: (/** @type {any} */ change = {}) => acts.update({ content: `${item().block.content}\nMore.`, ...change }),
    /** Every open comment, or those of one reviewer, marked handled in place. @param {(t: any) => boolean} [which] */
    address: (which = () => true) =>
      acts.update({ threads: item().block.threads.map((/** @type {any} */ x) => (which(x) ? { ...x, status: 'resolved' } : x)) }),
  };
  return acts;
}

/** The person’s comments the page shows as addressed, as its send names them (settles). @param {any} it */
export const addressedOf = (it) =>
  (it.block.threads ?? [])
    .filter((/** @type {any} */ t) => t.status === 'addressed' && t.comments[0].author === 'you')
    .map((/** @type {any} */ t) => ({ id: t.id, comments: t.comments.length }));
