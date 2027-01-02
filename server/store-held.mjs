// The pending read (#601, designs/architecture/store.md, “The pending read”): a list as memory will hold it once the emits
// held behind a commit are released, for in-process code whose decision would be wrong on a superseded list. Each call
// site is placed in tests/store-held-guard.test.mjs.

import { itemOf, noteReplaced, positionOf, turnItemsOf } from '../shared/item-index.mjs';
import { markedItemsOf } from '../shared/marked-items.mjs';
import { apply, patchSession } from '../shared/state.mjs';
import { withReply } from '../shared/state-replies.mjs';
import { Fifo } from './fifo.mjs';
import { pendingGlossary } from './store-held-glossary.mjs';
import { workQuery } from './work-query.mjs';

/** The lists a pending read covers: the events that change one, the key they name it by, and how an add names its entry. */
const LISTS = /** @type {const} */ ({
  items: { events: ['item.add', 'item.patch', 'item.move', 'item.text'], key: 'threadId', added: (/** @type {any} */ d) => d.item?.id },
  work: { events: ['work.add', 'work.patch'], key: 'convId', added: (/** @type {any} */ d) => d.entry?.id },
  // An agent's inbox (server/delivery.mjs): its entries are written in the same held write as the item they come from.
  inbox: { events: ['entry.add', 'entry.patch', 'entry.put'], key: 'sessionId', added: (/** @type {any} */ d) => d.entry?.id },
});
/**
 * The collections of whole entities a pending read covers, keyed by id: the event that puts one whole (the reducer
 * replaces it), the event that patches one if it has one, and the `remove` kind that deletes it. An app is read back by
 * the turn that shows, updates or retires it.
 */
const ENTITIES = /** @type {const} */ ({
  apps: { event: 'app', removed: 'app', patched: null },
  // A topic the turn or the page may have just opened (#637): startTopic reads it to make one topic per message. Every
  // write of a thread starts from it (#796, server/threads.mjs).
  threads: { event: 'thread', removed: 'thread', patched: null },
  // A session just made, or changed, behind a held commit: its writes diff against it, and its turn waits for it to be
  // published (#796's class in sessions, server/sessions.mjs).
  sessions: { event: 'session', removed: 'session', patched: 'session.patch', replied: 'session.reply' },
  // A persona just made behind a held commit, which a session joining it reads (POST /api/personas with join, and an
  // attached Claude Code session, #1247’s class).
  personas: { event: 'persona', removed: 'persona', patched: null },
  // A person’s record, whose next save changes only the fields it’s sent (#2794, server/people.mjs).
  people: { event: 'person', removed: null, patched: null },
  // A project changed behind a held commit, whose folder a `!` command runs in (#1292), or deleted there, which a delete
  // that counts the projects and a conversation started in one read (#119).
  projects: { event: 'project', removed: 'project', patched: null },
  // A wake just scheduled or changed behind a held commit, which arming its timer, firing it, canceling it and the
  // per-agent limit read (#623). One is removed by its own event, with `removed: true`, not by `remove`.
  schedules: { event: 'schedule', removed: null, patched: null, removedFlag: true },
});
/** Whether an event puts, patches, adds a kept reply to (#2083) or removes an entity of a collection. @param {any} e @param {any} ev */
function changesEntity(e, ev) {
  return ev.type === e.event || ev.type === e.patched || ev.type === e.replied || (ev.type === 'remove' && ev.data?.kind === e.removed);
}

/**
 * The names of what a held event touches, as the views are named: each list it changes (`items:<threadId>`) and each
 * collection (`entities:sessions`). @param {any} ev
 */
function touchedBy(ev) {
  const names = [];
  for (const [list, { events, key }] of Object.entries(LISTS))
    if (/** @type {readonly string[]} */ (events).includes(ev.type)) names.push(`${list}:${ev.data?.[key]}`);
  for (const [coll, e] of Object.entries(ENTITIES)) if (changesEntity(e, ev)) names.push(`entities:${coll}`);
  return names;
}

/**
 * The held emits, in order, with a count of the held events that touch each list and collection: a pending read of
 * one that nothing held touches is the published one, with no view to build. A busy room reads every agent’s inbox
 * while a commit holds its writes, and most inboxes have nothing held. The names are taken when a job is held, and
 * kept on it, so its release takes back exactly what it added, whatever its caller does to its object meanwhile.
 * @extends {Fifo<any>}
 */
export class HeldLog extends Fifo {
  /** @type {Map<string, number>} */
  touched = new Map();

  /** @param {any} job */
  push(job) {
    job.touches = touchedBy(job.held);
    for (const name of job.touches) this.touched.set(name, (this.touched.get(name) ?? 0) + 1);
    super.push(job);
  }

  shift() {
    return this.#untouch(super.shift());
  }

  pop() {
    return this.#untouch(super.pop());
  }

  /** @param {any} job */
  #untouch(job) {
    for (const name of job?.touches ?? []) {
      const n = (this.touched.get(name) ?? 0) - 1;
      if (n > 0) this.touched.set(name, n);
      else this.touched.delete(name);
    }
    return job;
  }
}

/** Whether a held event touches a view’s list or collection. @param {import('./store.mjs').Store} store @param {string} name */
const heldOn = (store, name) => Boolean(store.held) && /** @type {any} */ (store.heldLog).touched?.has(name) !== false;

/** @typedef {keyof typeof LISTS} PendingList */
/** @typedef {keyof typeof ENTITIES} PendingCollection */
/** @typedef {any} Entry  an item, a work entry or an app, as the reducer keeps it: their shapes aren’t typed yet (shared/state.mjs) */
/**
 * @typedef {{ [K in PendingList]: (key: string) => readonly Entry[] } & {
 *   app: (id: string) => Entry | undefined,
 *   item: (threadId: string, id: string) => Entry | undefined,
 *   turnItems: (threadId: string, turnId: string) => Entry[],
 *   cards: (threadId: string) => Entry[],
 *   running: (threadId: string) => Entry[],
 *   appReviews: (threadId: string) => Entry[],
 *   openReviews: (threadId: string) => Entry[],
 *   inboxEntry: (sessionId: string, id: string) => Entry | undefined,
 *   workEntry: (convId: string, id: string) => Entry | undefined,
 *   workQuery: (convId: string) => ReturnType<typeof workQuery>,
 *   apps: () => Readonly<Record<string, Entry>>,
 *   thread: (id: string) => Entry | undefined,
 *   threads: () => Readonly<Record<string, Entry>>,
 *   session: (id: string) => Entry | undefined,
 *   sessions: () => Readonly<Record<string, Entry>>,
 *   persona: (id: string) => Entry | undefined,
 *   person: (id: string) => Entry | undefined,
 *   project: (id: string) => Entry | undefined,
 *   projects: () => Readonly<Record<string, Entry>>,
 *   clock: (sessionId: string) => Entry | null,
 *   schedule: (id: string) => Entry | undefined,
 *   schedules: () => Readonly<Record<string, Entry>>,
 *   glossary: (threadId: string) => Readonly<Record<string, Entry>>,
 * }} PendingReads
 */

/**
 * The pending reads of a store: one per list in LISTS; for apps and threads, one entity by id and the whole
 * collection; every session, or one by id; one persona or project by id; every schedule, or one by id; and a thread’s
 * glossary (#1819, server/store-held-glossary.mjs).
 * @param {import('./store.mjs').Store} store @returns {PendingReads}
 */
export function pendingReads(store) {
  const reads = /** @type {any} */ ({});
  for (const list of /** @type {PendingList[]} */ (Object.keys(LISTS))) reads[list] = (/** @type {string} */ key) => pendingList(store, list, key);
  reads.item = (/** @type {string} */ threadId, /** @type {string} */ id) => pendingEntry(store, 'items', threadId, id);
  // A turn's own items, the cards that may wait for the person, the progress blocks still running and the open reviews of apps, through their indexes on the view's own entries,
  // as `item` reads one (#2113, designs/508/2113-open-cards.md).
  const items = (/** @type {string} */ threadId) => listView(store, 'items', threadId)?.entries ?? store.state.items?.[threadId] ?? [];
  reads.turnItems = (/** @type {string} */ threadId, /** @type {string} */ turnId) => turnItemsOf(items(threadId), turnId);
  reads.cards = (/** @type {string} */ threadId) => markedItemsOf(items(threadId), 'cards');
  reads.running = (/** @type {string} */ threadId) => markedItemsOf(items(threadId), 'running');
  reads.appReviews = (/** @type {string} */ threadId) => markedItemsOf(items(threadId), 'appReviews');
  reads.openReviews = (/** @type {string} */ threadId) => markedItemsOf(items(threadId), 'openReviews');
  reads.inboxEntry = (/** @type {string} */ sessionId, /** @type {string} */ id) => pendingEntry(store, 'inbox', sessionId, id);
  reads.workEntry = (/** @type {string} */ convId, /** @type {string} */ id) => pendingEntry(store, 'work', convId, id);
  reads.workQuery = (/** @type {string} */ convId) => workQuery(listView(store, 'work', convId)?.entries ?? store.state.work?.[convId] ?? []);
  reads.apps = () => pendingCollection(store, 'apps');
  reads.app = (/** @type {string} */ id) => pendingEntity(store, 'apps', id);
  reads.thread = (/** @type {string} */ id) => pendingEntity(store, 'threads', id);
  reads.threads = () => pendingCollection(store, 'threads');
  reads.session = (/** @type {string} */ id) => pendingEntity(store, 'sessions', id);
  reads.sessions = () => pendingCollection(store, 'sessions');
  reads.persona = (/** @type {string} */ id) => pendingEntity(store, 'personas', id);
  reads.person = (/** @type {string} */ id) => pendingEntity(store, 'people', id);
  reads.project = (/** @type {string} */ id) => pendingEntity(store, 'projects', id);
  reads.projects = () => pendingCollection(store, 'projects');
  reads.clock = (/** @type {string} */ sessionId) => pendingClock(store, sessionId);
  reads.schedule = (/** @type {string} */ id) => pendingEntity(store, 'schedules', id);
  reads.schedules = () => pendingCollection(store, 'schedules');
  reads.glossary = (/** @type {string} */ threadId) => pendingGlossary(store, threadId);
  return /** @type {PendingReads} */ (reads);
}

/**
 * An agent’s run clock as memory will hold it once what is held is released (shared/run-clock.mjs), so a clock changed
 * behind a held commit holds its agent at once (designs/architecture/run-clock.md, “Behind a held commit”).
 * @param {import('./store.mjs').Store} store @param {string} sessionId @returns {Entry|null}
 */
function pendingClock(store, sessionId) {
  const published = store.state.clocks && Object.hasOwn(store.state.clocks, sessionId) ? store.state.clocks[sessionId] : null;
  if (!store.held) return published;
  const s = { clocks: Object.assign(Object.create(null), published ? { [sessionId]: { ...published } } : {}) };
  for (let i = 0; i < store.heldLog.length; i++) {
    const { held, json } = store.heldLog.at(i);
    const removes = held.type === 'remove' && held.data?.kind === 'session' && held.data.id === sessionId;
    if (removes) delete s.clocks[sessionId];
    if (removes || !held.type?.startsWith('clock.') || held.data?.sessionId !== sessionId) continue;
    const { type, data } = JSON.parse(json);
    try {
      apply(s, type, data);
    } catch {
      // the reducer rejects it the same way, and the release holds it as rejected (#609): skipped
    }
  }
  return s.clocks[sessionId] ?? null;
}

/**
 * A collection of whole entities as memory will hold it once what is held is released: the published map itself when
 * nothing held touches it, else a frozen copy with each held put, patch or removal applied in order, from the JSON
 * release() will apply, shared by every read until the next held event that touches it. @param {import('./store.mjs').Store} store
 * @param {PendingCollection} coll @returns {Readonly<Record<string, Entry>>}
 */
function pendingCollection(store, coll) {
  const published = store.state[coll] ?? {};
  if (!heldOn(store, `entities:${coll}`)) return published;
  const v = collectionView(store, coll);
  if (!v.entries) return published;
  if (v.copiedAt !== v.changes) {
    v.copy = Object.freeze({ ...v.entries });
    v.copiedAt = v.changes;
  }
  return v.copy;
}

/** One entity of a collection as memory will hold it once what is held is released, with no copy of the collection. @param {import('./store.mjs').Store} store @param {PendingCollection} coll @param {string} id */
function pendingEntity(store, coll, id) {
  if (!heldOn(store, `entities:${coll}`)) return store.state[coll]?.[id];
  const v = collectionView(store, coll);
  return (v.entries ?? store.state[coll])?.[id];
}

/**
 * A collection's view, as a list's is kept (pendingList): each held event is applied once, not once per read, so a
 * session written per streamed chunk behind a stuck fsync costs each write the new events, not all of them. Entities
 * are replaced whole, and a patch makes a new one as the reducer's does, so none is ever mutated.
 * @param {import('./store.mjs').Store} store @param {PendingCollection} coll
 */
function collectionView(store, coll) {
  const name = `entities:${coll}`;
  let v = store.views.get(name);
  if (!v || v.version !== store.version || v.state !== store.state) {
    v = { version: store.version, state: store.state, seen: 0, entries: null, changes: 0, copy: null, copiedAt: -1 };
    store.views.set(name, v);
  }
  const { event, patched, replied } = ENTITIES[coll];
  for (; v.seen < store.heldLog.length; v.seen++) {
    const { held, json } = store.heldLog.at(v.seen);
    if (!changesEntity(ENTITIES[coll], held)) continue;
    v.entries ??= { ...(store.state[coll] ?? {}) };
    v.changes++;
    const { type, data } = JSON.parse(json);
    try {
      if (type === event && ENTITIES[coll].removedFlag && data.removed) delete v.entries[data.id];
      else if (type === event) v.entries[data.id] = data;
      // As the reducer applies it: a patch for a session that's gone changes nothing.
      else if (type === patched) {
        if (v.entries[data.id]) v.entries[data.id] = patchSession(v.entries[data.id], data);
      } else if (type === replied) {
        if (v.entries[data.id]) v.entries[data.id] = withReply(v.entries[data.id], data);
      } else delete v.entries[data.id];
    } catch {
      // the reducer rejects it the same way (missing data), and the release holds it as rejected (#609): skipped
    }
  }
  return v;
}

/**
 * One entry of a list as memory will hold it once what is held is released (#712b): an item of a thread, or a work
 * entry of a conversation (#2083). It reads the published list through its index, or the copy a held event made of the
 * entry, so a read costs the held events, never the list’s length: every answer to a review is held for its sync and
 * reads its item (#2602). Once a whole-list read has made the list’s view, it reads the view’s own entries. @param {import('./store.mjs').Store} store @param {PendingList} list @param {string} key @param {string} id
 */
function pendingEntry(store, list, key, id) {
  const published = store.state[list]?.[key] ?? [];
  if (!heldOn(store, `${list}:${key}`)) return itemOf(published, id);
  // A reader of the whole list made its view: read that, so the two reads give one object.
  const whole = store.views.get(`${list}:${key}`);
  if (whole?.version === store.version && whole.state === store.state) return itemOf(listView(store, list, key)?.entries ?? published, id);
  const { own } = entryView(store, list, key);
  return own.has(id) ? own.get(id) : itemOf(published, id);
}

/**
 * A list’s held entries, by id, with every held event applied: each event is applied to a short list of the entries it
 * names, copied from the published ones, as the reducer would apply it to the whole list, and its entries are kept in
 * the order it leaves them, the first of each id only, as itemOf finds it. @param {import('./store.mjs').Store} store
 * @param {PendingList} list @param {string} key @returns {{ own: Map<string, Entry> }}
 */
function entryView(store, list, key) {
  const name = `entries:${list}:${key}`;
  let v = store.views.get(name);
  if (!v || v.version !== store.version || v.state !== store.state) {
    v = { version: store.version, state: store.state, seen: 0, own: new Map() };
    store.views.set(name, v);
  }
  const { events, key: by, added } = LISTS[list];
  const published = store.state[list]?.[key] ?? [];
  for (; v.seen < store.heldLog.length; v.seen++) {
    const { held, json } = store.heldLog.at(v.seen);
    if (!(/** @type {readonly string[]} */ (events).includes(held.type)) || held.data?.[by] !== key) continue;
    const { type, data } = JSON.parse(json); // what release() will apply, not the caller’s object, which may have changed
    const named = type.endsWith('.add') ? added(data) : (data.id ?? data.entry?.id);
    const was = v.own.get(named) ?? itemOf(published, named);
    // The published entry is never touched: the event applies to a copy, which the view keeps.
    const entries = was === undefined ? [] : [v.own.has(named) ? was : structuredClone(was)];
    try {
      apply({ [list]: { [key]: entries } }, type, data);
    } catch {
      continue; // the release holds it as rejected (#609), and the reducer’s throw changed nothing: skipped
    }
    for (const e of entries.toReversed()) if (e?.id !== undefined) v.own.set(e.id, e);
  }
  return v;
}

/**
 * One list as memory will hold it once what is held is released: the published array itself when nothing is held,
 * else a copy the caller may keep, whose entries no held event touched are the published objects.
 * @param {import('./store.mjs').Store} store @param {PendingList} list @param {string} key @returns {readonly Entry[]}
 */
function pendingList(store, list, key) {
  const v = listView(store, list, key);
  if (!v) return store.state[list]?.[key] ?? [];
  // One copy per change, shared by every read until the next held event: readers in a loop don't copy the list each time.
  if (v.copiedAt !== v.seen) {
    v.copy = Object.freeze([...v.entries]);
    v.copiedAt = v.seen;
  }
  return v.copy;
}

/**
 * A list's view with every held event applied, or null when no held event touches the list, whose published array is
 * then what's pending. The null is a saving, not the guard against a view left from an earlier hold: a view is made
 * again here whenever the state has changed since it was (its version), so one read through this is never stale.
 * What was stale was a view read without being brought up to date. @param {import('./store.mjs').Store} store @param {PendingList} list @param {string} key
 */
function listView(store, list, key) {
  const name = `${list}:${key}`;
  if (!heldOn(store, name)) return null;
  let v = store.views.get(name);
  if (!v || v.version !== store.version || v.state !== store.state) {
    v = { version: store.version, state: store.state, seen: 0, entries: [...(store.state[list]?.[key] ?? [])], own: new Set(), copy: null, copiedAt: -1 };
    store.views.set(name, v);
  }
  // A held job leaves heldLog by release, which records, or unapplied, dropped for its sync or with a run that threw,
  // which clears the views (store-synced.mjs): so a view whose version holds has seen a prefix of it.
  applyHeld(store, v, list, key); // an event the reducer rejects is skipped, as the release holds it (#609)
  return v;
}

/** Applies to a view the held jobs it hasn’t seen. @param {import('./store.mjs').Store} store @param {any} v @param {PendingList} list @param {string} key */
function applyHeld(store, v, list, key) {
  const { events, key: by, added } = LISTS[list];
  for (; v.seen < store.heldLog.length; v.seen++) {
    const { held, json } = store.heldLog.at(v.seen);
    if (!(/** @type {readonly string[]} */ (events).includes(held.type)) || held.data?.[by] !== key) continue;
    const { type, data } = JSON.parse(json); // what release() will apply, not the caller’s object, which may have changed
    if (type.endsWith('.add')) v.own.add(added(data));
    else {
      // The published entry is never touched: the first held event on it takes a copy, which replaces it in the view.
      const at = positionOf(v.entries, data.id);
      if (at >= 0 && !v.own.has(data.id)) {
        v.entries[at] = structuredClone(v.entries[at]);
        noteReplaced(v.entries, at); // the copy replaces the entry: an index that kept the old object reads the copy (#2113)
      }
      v.own.add(data.id);
    }
    try {
      apply({ [list]: { [key]: v.entries } }, type, data);
    } catch {
      // The release holds this event as rejected (#609), and by the reducer's contract its throw changed nothing, so
      // the view skips it too: what is pending stays what the release will publish.
    }
  }
}
