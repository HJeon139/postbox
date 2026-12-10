// Each conversation’s search index on the server (#1155), so the page’s search box finds items it hasn’t loaded. Built
// in batches the first time a conversation is searched, then kept current as its items change, as the page’s own index was
// (shared/search-index.mjs): an add or a patch rewrites that item’s entry alone, and streamed text waits for the reply
// to finish. A Retry, which replaces the state, drops them all.

import { itemOf } from '../shared/item-index.mjs';
import { SearchIndex } from '../shared/search-index.mjs';
import { searchText } from '../shared/search-text.mjs';
import { publicItems } from './public-state.mjs';

/** @type {WeakMap<object, ReturnType<typeof threadSearch>>} */
const shared = new WeakMap();
const BUILD_BATCH = 256;
const yieldTurn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A store’s one search, which the page’s route and the agents’ search_conversation both read (#1340), so a conversation
 * is indexed once.
 * @param {Parameters<typeof threadSearch>[0]} store
 */
export function searchOf(store) {
  let s = shared.get(store);
  if (!s) shared.set(store, (s = threadSearch(store)));
  return s;
}

/**
 * @typedef {{ state: any, subscribe: (fn: (ev: any) => void) => void, onReload: (fn: () => void) => void }} SearchStore
 * @typedef {{ changed: Map<string, any>, ready?: Promise<SearchIndex | null> }} Build
 */

/** @param {SearchStore} store @param {() => Promise<unknown>} [yieldWork] */
export function threadSearch(store, yieldWork = yieldTurn) {
  return new ThreadSearch(store, yieldWork);
}

class ThreadSearch {
  /** @type {Map<string, SearchIndex>} */
  #indexes = new Map();
  /** @type {Map<string, Build>} */
  #builds = new Map();

  /** @param {SearchStore} store @param {() => Promise<unknown>} yieldWork */
  constructor(store, yieldWork) {
    this.store = store;
    this.yieldWork = yieldWork;
    store.subscribe((ev) => this.#hear(ev));
    store.onReload(() => {
      this.#indexes.clear();
      this.#builds.clear();
    });
  }

  /** @param {any} ev */
  #hear(ev) {
    const d = ev.data ?? {};
    const { threadId } = d;
    if (ev.type === 'remove' && d.kind === 'thread') {
      this.#indexes.delete(d.id);
      this.#builds.delete(d.id);
    }
    if (!this.#indexes.has(threadId) && !this.#builds.has(threadId)) return;
    if (ev.type === 'item.add') this.#reindex(threadId, d.item.id, d.item);
    else if (ev.type === 'item.patch' || ev.type === 'item.move') {
      this.#reindex(threadId, d.id, itemOf(this.store.state.items[threadId] ?? [], d.id));
      if (ev.type === 'item.move') this.#reindex(threadId, d.stub.id, d.stub);
    }
  }

  /** @param {string} threadId @param {string} id @param {any} item */
  #reindex(threadId, id, item) {
    const build = this.#builds.get(threadId);
    if (build) {
      build.changed.delete(id);
      build.changed.set(id, item);
    } else this.#indexes.get(threadId)?.put(id, searchText(item), item);
  }

  /** @param {string} threadId @param {Build} build */
  async #makeIndex(threadId, build) {
    const list = publicItems(this.store.state, threadId) ?? [];
    const length = list.length;
    const index = new SearchIndex();
    for (let i = 0; i < length; i++) {
      if (i && i % BUILD_BATCH === 0) {
        await this.yieldWork();
        if (this.#builds.get(threadId) !== build) return null;
      }
      const item = list[i];
      index.put(item.id, searchText(item), item);
    }
    let applied = 0;
    // The old build order is followed by the last change to each touched item, in live event order.
    for (const [id, item] of build.changed) {
      build.changed.delete(id);
      index.put(id, searchText(item), item);
      if (++applied % BUILD_BATCH === 0 && build.changed.size) {
        await this.yieldWork();
        if (this.#builds.get(threadId) !== build) return null;
      }
    }
    this.#builds.delete(threadId);
    this.#indexes.set(threadId, index);
    return index;
  }

  /** @param {string} threadId */
  #indexWhenReady(threadId) {
    const ready = this.#indexes.get(threadId);
    if (ready) return ready;
    const pending = this.#builds.get(threadId)?.ready;
    if (pending) return pending;
    const build = /** @type {Build} */ ({ changed: new Map() });
    this.#builds.set(threadId, build);
    build.ready = this.#makeIndex(threadId, build).finally(() => {
      if (this.#builds.get(threadId) === build) this.#builds.delete(threadId);
    });
    return build.ready;
  }

  /** A conversation’s completed index, if it has been searched. @param {string} threadId */
  indexOf(threadId) {
    return this.#indexes.get(threadId) ?? null;
  }

  /** @param {string} threadId @param {string} q @param {number} k */
  async search(threadId, q, k) {
    while (Object.hasOwn(this.store.state.threads, threadId)) {
      const index = await this.#indexWhenReady(threadId);
      if (index && this.#indexes.get(threadId) === index) {
        return index.search(q, { k }).map((hit) => ({ ...hit, item: index.entries.get(hit.id)?.source }));
      }
    }
    return [];
  }
}
