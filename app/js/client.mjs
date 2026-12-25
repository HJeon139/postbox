// The client store and the live connection. It loads the whole state once, then applies numbered events
// from the server-sent event stream with the same reducer the server uses. On a dropped connection the
// browser reconnects with the last number it saw; events at or below it are ignored, so nothing is
// applied twice. If the server no longer has the events, it says "resync" and the state is refetched.
// The numbers count within a history epoch, which the state names and the stream request echoes: after
// a restart the server runs on a new one, and says "resync" to a page from the old one, whose numbers may
// name events the server never kept (server/live-streams.mjs). The page's epoch is the one its loaded
// state came with, never one heard on the stream alone.

import { applyOnPage } from '/shared/inbox-page.mjs';
import { itemOf, positionOf } from '/shared/item-index.mjs';
import { needsYouNow } from '/shared/needs.mjs';
import { emptyState, ownState, PUBLIC_EVENT_TYPES, STREAM } from '/shared/state.mjs';
import { fetchRange, gate, loading, place } from './item-ranges.mjs';
import { holdPress } from './press-once.mjs';
import { refillQuery } from './refill-query.mjs';
import { ask } from './requests.mjs';
import { hearWork } from './work-cache.mjs';

// The event types the page hears: every public type in shared/state.mjs's table, and the cursor the server sends in
// place of any other (server/public-state.mjs).
const EVENT_TYPES = [STREAM.cursor, ...PUBLIC_EVENT_TYPES];

export const client = {
  /** @type {ReturnType<typeof emptyState> | null} */
  state: null,
  // Each thread’s header facts (shared/thread-header.mjs, #1155), from /api/state and then the stream’s header frames.
  headers: {},
  // The conversations the page has open, each with how many views show it, and the range of items it holds of each
  // (app/js/item-ranges.mjs, app/js/open-threads.mjs). The page holds no other conversation’s items.
  /** @type {Map<string, number>} */
  open: new Map(),
  /** @type {Map<string, import('./item-ranges.mjs').Range>} */
  ranges: new Map(),
  workRooms: new Set(),
  // File declarations change which inline references have a target, even when the page hasn’t loaded that ledger.
  workFileSeq: new Map(),
  /** @type {ReturnType<typeof import('../../server/page-state.mjs').pageState>['config'] | null} */
  config: null,
  /** @type {((text: string) => Promise<boolean>) | null} asks whether a save may stop running work (narrow-confirm.mjs) */
  confirmNarrowing: null,
  /** @type {((build: any, epoch: string) => Promise<boolean>) | null} whether the page loads itself again, for another build’s state (page-version.mjs) */
  loadsInstead: null,
  seq: 0,
  epoch: '',
  // Whether the server can save changes, and why not (ST-3): { writable, cause: { code, message } | null, lost, warning,
  // retrying, savedThrough }, from /api/state and then the stream’s `status` frames (app/js/store-line.mjs).
  /** @type {{ writable: boolean, cause: { code?: string, message?: string } | null, warning?: string | null, retrying: boolean, savedThrough: number } | null} */
  store: null,
  connection: 'connecting',
  attempts: 0,
  listeners: new Set(),
  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  },
  // Each listener apart: one that throws on a change is logged, and the rest still hear it (#2094). Unguarded, one
  // part of the page that couldn’t take a change stopped every part after it, and a load’s or a range’s own promise.
  emit(change) {
    for (const fn of this.listeners) {
      try {
        fn(change);
      } catch (e) {
        console.error(`A part of the page couldn’t take the change “${change?.type}”:`, e);
      }
    }
  },
};

export async function load() {
  const r = await fetch('/api/state', { cache: 'no-store' });
  if (!r.ok) throw new Error('Postbox’s server didn’t answer. Check that it’s running, then reload.');
  const { seq, epoch, state, config, store, headers, live, workRooms } = await r.json();
  // Another build’s state, which this page’s code may not read: it loads itself again instead, if nothing holds it.
  if (await client.loadsInstead?.(config?.build, epoch ?? '')) return new Promise(() => {});
  const next = ownState(state);
  await refill(next, epoch);
  client.state = next;
  client.headers = headers ?? {};
  client.workRooms = new Set(workRooms ?? []);
  client.workFileSeq = new Map();
  client.config = config;
  client.seq = seq;
  client.epoch = epoch ?? '';
  client.store = store ?? null;
  client.live = live ?? []; // the running turns’ live state, which live-frames.mjs applies on load
  client.emit({ type: 'load' });
}

/**
 * Loads each open conversation’s items again into a state the page is about to take (a resync): the range it held, or
 * its latest when that held the newest item, so what you read stays and nothing is loaded twice. One that fails, or
 * comes from another history, is loaded fresh by its view.
 * @param {any} next @param {string} epoch
 */
async function refill(next, epoch) {
  const ranges = new Map();
  await Promise.all(
    [...client.open.keys()].map(async (id) => {
      const answer = await fetchRange(id, refillQuery(id, client.ranges.get(id), client.state?.items[id] ?? [])).catch(() => null);
      if (!answer || (answer.epoch ?? epoch) !== epoch) return;
      loading(ranges, id);
      place(next, ranges, answer, 'replace');
    }),
  );
  client.ranges = ranges;
}

// Whether the last numbered frame was one the page had (seq at or below its own). The unnumbered frames sent right after
// an event are as old: a header the state has moved past, a rejected event's resync that would reload for nothing (#1264).
let behind = false;

/**
 * One numbered frame from the stream: an event the page applies, or a cursor that only moves its place on.
 * @param {string} t @param {MessageEvent} e
 */
function hear(t, e) {
  const seq = Number(e.lastEventId);
  behind = Boolean(seq) && seq <= client.seq;
  if (behind) return;
  // A cursor stands for an event the page doesn't see: it moves the page's place on, and nothing else.
  if (t === STREAM.cursor) {
    client.seq = seq || client.seq;
    return;
  }
  const data = JSON.parse(e.data);
  // An item’s change applies only to a range the page holds (app/js/item-ranges.mjs).
  const verdict = t.startsWith('item.') ? gate(S(), client.ranges, t, data, seq) : 'apply';
  client.seq = seq || client.seq;
  if (verdict === 'reload') client.emit({ type: 'range.stale', data: { threadId: data.threadId } });
  if (verdict === 'beyond') client.emit({ type: 'item.beyond', data: { threadId: data.threadId, item: data.item } });
  // An item moved past the range's end: the state has its stub in its place, which the transcript draws.
  if (verdict === 'moved') client.emit({ type: t, data: { ...data, past: true } });
  if (verdict !== 'apply') return;
  const work = t === 'work.add' || t === 'work.patch';
  if (t === 'work.add') client.workRooms.add(data.convId);
  if (t === 'turn.archive' || (t === 'work.add' && data.entry.kind === 'file')) client.workFileSeq.set(data.convId, client.seq);
  if (work && !hearWork(client.state, t, data, client.seq)) return;
  if (!work) applyOnPage(client.state, t, data);
  // A session’s change comes as only its changed fields (designs/508, “Store events”); listeners hear the whole
  // session, as they did when the server sent it whole.
  if (t === 'session.patch' || t === 'session.reply') {
    const se = S().sessions[data.id];
    if (se) client.emit({ type: 'session', data: se });
  } else client.emit({ type: t, data });
}

/** @type {EventSource | null} */
let es = null;
/**
 * Opens the page's stream, in place of any open one. `quiet`: the page's own reconnect for the conversations it has
 * open (reopen), which from open to open tells the rest of the page nothing, as the outbox and app checks hear a
 * connection's return. @param {{ quiet?: boolean }} [o]
 */
export function connect({ quiet = false } = {}) {
  es?.close();
  behind = false; // a new stream starts from the page’s own seq: what follows its backlog, a snapshot included, is new
  // Item events only for the conversations open here (#1155); every other event, and each thread’s header, for all.
  const open = encodeURIComponent([...client.open.keys()].join(','));
  es = new EventSource(`/api/stream?since=${client.seq}&epoch=${encodeURIComponent(client.epoch)}&open=${open}`);
  es.onopen = () => {
    const was = client.connection;
    client.connection = 'open';
    client.attempts = 0;
    if (!quiet || was !== 'open') client.emit({ type: 'connection', was });
  };
  es.onerror = () => {
    client.attempts++;
    client.connection = 'reconnecting';
    client.emit({ type: 'connection' });
    // EventSource retries by itself, resending Last-Event-ID. If it gave up, start again.
    if (es?.readyState === EventSource.CLOSED) setTimeout(connect, Math.min(8000, 1000 * client.attempts));
  };
  for (const t of EVENT_TYPES) es.addEventListener(t, (e) => hear(t, /** @type {MessageEvent} */ (e)));
  // The epoch the stream runs on, its first frame. The page’s epoch is only ever the one that came with a state it
  // loaded: a frame naming another means the state the page shows is from a history the server no longer runs on, so it
  // loads the state again, as a resync does. Taking the epoch from the frame would, if that load then failed, send the
  // new epoch with the old state on the next reconnect, which the server would accept at an equal seq.
  es.addEventListener(STREAM.epoch, (e) => {
    behind = false;
    if ((JSON.parse(e.data) ?? '') !== client.epoch) void resync();
  });
  es.addEventListener(STREAM.resync, () => (behind ? undefined : resync()));
  // A thread’s header, unnumbered: it follows the event that changed it, and null says the thread was removed.
  // A running turn’s live frame, unnumbered and unstored: live-frames.mjs applies it (live-progress.md).
  es.addEventListener(STREAM.live, (e) => behind || client.emit({ type: 'live', data: JSON.parse(e.data) }));
  es.addEventListener(STREAM.header, (e) => {
    if (behind) return;
    const { threadId, header } = JSON.parse(e.data);
    if (header) client.headers[threadId] = header;
    else delete client.headers[threadId];
    client.emit({ type: 'header', data: { threadId, header } });
  });
  // The store’s status, unnumbered: each time it can’t save, or can again (app/js/store-line.mjs).
  es.addEventListener(STREAM.status, (e) => {
    client.store = JSON.parse(e.data);
    client.emit({ type: 'store' });
  });
}

/**
 * Opens the stream again with the conversations open now (app/js/open-threads.mjs), at most once a task, so closing one
 * and opening another reconnects once. Not before the page’s first connect, nor during a resync, which connects itself.
 */
let reopening = false;
export function reopen() {
  if (reopening) return;
  reopening = true;
  queueMicrotask(() => {
    reopening = false;
    if (es && !resyncing) connect({ quiet: true });
  });
}

// Loads the state again and reconnects on the epoch it came with; one at a time, so the epoch frame and the resync
// frame the server sends together load once. While the load fails, the page keeps its state and its epoch, and
// connects again shortly: naming the old epoch, it’s told to resync again, until a load succeeds.
/** @type {Promise<void> | null} */
let resyncing = null;
export function resync() {
  es?.close(); // the old stream stops applying another history’s events onto this state while the load runs
  resyncing ??= load()
    .then(connect, () => {
      client.attempts++;
      client.connection = 'reconnecting';
      client.emit({ type: 'connection' });
      setTimeout(connect, Math.min(8000, 1000 * client.attempts));
    })
    .finally(() => {
      resyncing = null;
    });
  return resyncing;
}

// Browsers allow 6 connections per host over HTTP/1.1, and each open tab’s stream holds one. Close the
// stream when this page goes away (including into the back/forward cache) and reopen it when it returns.
addEventListener('pagehide', () => {
  es?.close();
  es = null;
});
addEventListener('pageshow', (e) => {
  if (e.persisted && client.state) connect();
});

/**
 * API calls. Errors carry the server’s plain-English message, and for a host’s failure what to do next (#120). A write
 * made by a click holds its control until it’s answered, so one press is one request (#2102, press-once.mjs).
 */
export function api(path, body, method = 'POST') {
  const answer = ask(path, body, method).catch((/** @type {any} */ e) => {
    // A save that would stop an agent’s running work asks first (narrow-confirm.mjs, #2156): confirmed, it goes again;
    // kept, nothing is saved, and it settles as a quiet refusal (code “kept”), which no caller reports as saved or failed.
    if (e?.code !== 'narrows' || typeof client.confirmNarrowing !== 'function') throw e;
    return client.confirmNarrowing(e.message).then((go) => {
      if (go) return ask(path, { ...body, confirmStop: true }, method);
      throw Object.assign(new Error('Kept the old setting.'), { code: 'kept' });
    });
  });
  // A read holds nothing: only a write is a press that changes something.
  return method === 'GET' ? answer : holdPress(answer, client);
}

// ── Selectors ───────────────────────────────────────────────────────────────────────────

export function S() {
  if (!client.state) throw new Error('Postbox’s state has not loaded yet.');
  return client.state;
}
/** The page configuration arrives with its state. */
export function pageConfig() {
  if (!client.config) throw new Error('Postbox’s configuration has not loaded yet.');
  return client.config;
}
/** A project’s conversations: direct messages and rooms. Side threads and topic threads hang off them. */
export const threadsOf = (projectId) => Object.values(S().threads).filter((t) => t.projectId === projectId && t.kind !== 'side' && t.kind !== 'topic');
export const topicsOf = (projectId) => Object.values(S().threads).filter((t) => t.projectId === projectId && t.kind === 'topic' && S().threads[t.parentId]);
/** Where a thread of any kind opens: a conversation in the main pane, a side or topic thread in the panel beside its conversation. */
export const hrefOf = (threadId) => {
  const t = S().threads[threadId];
  return t && (t.kind === 'side' || t.kind === 'topic') ? `#/t/${t.parentId}/side/${t.id}` : `#/t/${threadId}`;
};
/** A thread’s whole address, to share (#121): Copy link and the composer’s # give it, and an agent reads its id. */
export const threadLink = (threadId) => new URL(hrefOf(threadId), location.href).href;
export const sessionsOf = (threadId) => (S().threads[threadId]?.members ?? []).map((id) => S().sessions[id]).filter(Boolean);
/** @returns {import('/shared/stored-types.mjs').Item[]} */
export const itemsOf = (threadId) => S().items[threadId] ?? [];
/** @type {import('/shared/thread-header.mjs').ThreadHeader} */
const NO_HEADER = Object.freeze({ count: 0, lastAt: null, speakers: [], asks: [], blocks: {} });
/** A thread’s header facts: what the page shows about it without its items (#1155). */
export const headerOf = (threadId) => client.headers[threadId] ?? NO_HEADER;
/** The item with this id in a conversation, in O(1) through the store’s index (#712b). */
export const itemIn = (threadId, id) => itemOf(itemsOf(threadId), id);
/** Where that item sits in its conversation’s list, or -1, in O(1) (#712b). */
export const placeIn = (threadId, id) => positionOf(itemsOf(threadId), id);
export const persona = (id) => S().personas[id];
export const busy = (se) => ['think', 'gen', 'tool'].includes(se?.state);
/**
 * Stops an agent’s turn (#126). With background jobs running, the server asks first (#129): it resolves to { ask }, and
 * the ask shows in the agent’s conversation (se.stopAsk). jobs answers it, 'stop' or 'keep', for the turn it asked about.
 * turnId names the turn a Stop was for; end ends an idle staying temporary agent, which no other Stop does (server/child-stay.mjs).
 * @param {{ id: string }} se @param {'stop' | 'keep' | null} [jobs] @param {string | null} [turnId] @param {boolean} [end]
 */
export const stopSession = (se, jobs = null, turnId = null, end = false) =>
  api(`/api/sessions/${se.id}/stop`, { ...(jobs ? { jobs } : {}), ...(turnId ? { turnId } : {}), ...(end ? { end } : {}) }).then((r) => r?.result ?? null);
/**
 * The sessions of a conversation’s side threads (#121): forks that answered while their session was busy, and from
 * before #110, the sessions each wake started there. Topic threads aren’t in it: the person forked those.
 */
export const sideSessionsOf = (threadId) =>
  Object.values(S().threads)
    .filter((t) => t.kind === 'side' && t.parentId === threadId)
    .flatMap((t) => sessionsOf(t.id));
/** The sessions speaking in a thread: its own, and any session whose turn is in it now (a side thread’s, #110). */
export const sessionsAt = (threadId) => [
  ...sessionsOf(threadId),
  ...Object.values(S().sessions).filter((se) => se.sideTurn?.threadId === threadId && !sessionsOf(threadId).includes(se)),
];
// Side-thread sessions count with the rest (#121): one waiting on a permission prompt needs you as much as any.
export const liveSessions = () =>
  Object.values(S().sessions).filter((se) => {
    const t = S().threads[se.threadId];
    return !se.retiredFork && t && !(t.kind === 'side' && !S().threads[t.parentId]);
  });
// Every kind its ring pulses for: a refused step and a tool it asked for too (#285). Those of the one looking: a need
// for another person rings them, not this page (#1742, app/js/needs-mine.mjs).
export const needsYou = () => liveSessions().filter((se) => needsYouNow(se, client.config?.me?.id));
