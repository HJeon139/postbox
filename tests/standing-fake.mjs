// A fake room for the standing-ask reader’s tests (server/standing-reader.mjs, #2310): a conversation th whose reader
// (rt.standing) answers each call in turn, as claudeOnce does, and never calls a model.

import { noteMarked } from '../shared/marked-items.mjs';

/**
 * A room with these items, newest last. `answers`: what the reader answers, one a call, the last again after; an
 * object is sent as JSON, a string as it is, and null is a failed call. @param {any[]} items @param {any[]} answers
 * @param {any} [thread]
 */
export function room(items, answers, thread = { id: 'th', kind: 'thread' }) {
  /** @type {string[]} */
  const prompts = [];
  /** @type {any[]} the work ledger’s entries */
  const spent = [];
  const rt = {
    prompts,
    spent,
    /** @type {any} */
    standing: async (/** @type {string} */ prompt) => {
      prompts.push(prompt);
      const a = answers[Math.min(prompts.length - 1, answers.length - 1)];
      return a === null ? null : { text: typeof a === 'string' ? a : JSON.stringify(a), costUsd: 0.002 };
    },
    store: {
      items: () => items,
      item: (/** @type {string} */ _th, /** @type {string} */ id) => items.find((it) => it.id === id),
      writable: true,
      epoch: 1,
      state: { threads: { [thread.id]: thread } },
    },
    threads: {
      lineage: () => [thread.id],
      patch: (/** @type {string} */ _id, /** @type {any} */ patch) => Object.assign(thread, patch),
      patchItem(/** @type {string} */ _th, /** @type {string} */ id, /** @type {any} */ patch) {
        const p = items.findIndex((it) => it.id === id);
        Object.assign(items[p], patch);
        noteMarked(items, p, patch);
      },
    },
    sessions: { in: () => [] },
    delivery: { inbox: () => [] },
    ledger: {
      convOf: () => 'th',
      add(/** @type {string} */ _c, /** @type {any} */ e) {
        spent.push(e);
        return e;
      },
    },
  };
  return { rt, thread };
}

/** Appends items, each with its place. @param {any[]} items @param {any[]} more */
export const add = (items, more) => {
  for (const it of more) items.push({ ...it, at: items.length });
};
export const said = (/** @type {string} */ id, /** @type {string} */ text, to = ['lead']) => ({ id, kind: 'user', text, to });
export const agent = (/** @type {string} */ id, /** @type {string} */ text) => ({ id, kind: 'agent', handle: 'lead', text });

/** The ids a call read, in its order: those of the person’s words, between its said markers. @param {string} prompt */
export const readIn = (prompt) => [...prompt.slice(prompt.lastIndexOf('<said-')).matchAll(/^\[(\w+)\]/gm)].map((m) => m[1]);

/** What each item keeps now, by id. @param {any[]} items */
export const keptOf = (items) => Object.fromEntries(items.filter((it) => it.kept).map((it) => [it.id, it.kept]));
