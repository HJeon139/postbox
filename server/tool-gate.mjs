// The one write gate for agent tools (#508's storage design, "When a write fails (ST-3)"): while the store can't be
// written, a tool that would write is refused with the cause, and a tool that only reads answers. server/mcp.mjs calls
// it for a local turn's tools and server/remote/turns-tools.mjs for a host's, so no path reaches a write tool around it
// (#637: a host's call had no gate, and its writes changed memory the next load didn't have).
// The same two wait here until what a call wrote is on disk before its agent hears that it went through (unsaved).

/**
 * The tools that read and never write, the asset reads (#516) among them. Every rule about “a tool that only reads” is
 * this set: such a tool answers while the store is closed (closedTo); a scheduled wake’s recovery doesn’t name it
 * (scheduled-wakes.mjs); calling it isn’t an answer (empty-reply.mjs); and a host’s repeat of it runs it again rather
 * than being answered from a kept, cut copy (remote/turns-tools.mjs). A new read tool joins it here, and only here.
 */
export const READ_TOOLS = new Set([
  'read_conversation',
  'read_message',
  'search_conversation',
  'list_assets',
  'read_asset',
  'search_assets',
  'read_app',
  'read_worktrees',
]);

/**
 * Postbox’s tools that look rather than answer: the reads; view_app, which shows the agent a picture of an app as the
 * person sees it; and ask_advisor, whose advice the answer may follow. Words and progress blocks written before a look
 * were written before the agent knew what it showed, so they don’t answer the person (ending-reaction.mjs, owesAnswer).
 * A view_app that shows the person a card instead acts (answersNoOne).
 */
export const LOOKS = new Set([...READ_TOOLS, 'view_app', 'ask_advisor']);

/**
 * Postbox’s tools that answer no one: they look, ask, or keep something for later (a wake, a term). A turn that called
 * nothing else still owes its reply.
 */
export const NO_ANSWER = new Set([...LOOKS, 'permission_prompt', 'schedule_wake', 'cancel_wake', 'define_term']);

/**
 * Whether a call to one of Postbox’s tools answered no one (NO_ANSWER). A view_app that returned no picture but showed
 * the person a card asking to download its browser, or joined one (`waiting`, view-app/consent.mjs), asked them
 * something: it acts, and its turn has a reply. @param {string} name  the tool’s own name @param {any} [r]  its result
 */
export const answersNoOne = (name, r) => NO_ANSWER.has(name) && !(name === 'view_app' && r?.waiting === true);

/**
 * Whether a call to one of Postbox’s tools is work its turn has to report: it acted, and did more than react. The one
 * place that says so (#1591): a turn that only replies coming back woke, and that did no work, may end its exchange
 * (reply-back.mjs, endedExchange). What shows as a step (tool-labels.mjs, QUIET) is a display choice and decides no
 * wake: list_assets shows and read_conversation doesn’t, and neither is work.
 * @param {string} name  the tool’s own name @param {any} [r]  its result
 */
export const isOwnWork = (name, r) => !answersNoOne(name, r) && name !== 'react';

/** The tool’s own name, when a harness’s call is to Postbox’s server (mcp__postbox__react), else null. @param {unknown} name */
export const postboxTool = (name) => /^mcp__postbox__(.+)$/.exec(String(name ?? ''))?.[1] ?? null;

/**
 * The cause to refuse a tool with while the store is closed, or null when it may run.
 * @param {any} rt @param {string} name @returns {string | null}
 */
export const closedTo = (rt, name) => (!rt.store.writable && !READ_TOOLS.has(name) ? rt.store.cause.message : null);

/** Each store’s sync under way, and the one that starts when it ends. @type {WeakMap<any, { now: Promise<void> | null, next: Promise<void> | null }>} */
const SYNCS = new WeakMap();

/** Whether everything written so far is on disk already, with nothing waiting to be. @param {any} store */
const isSynced = (store) => store.savedThrough >= store.state.seq && !store.held && !store.waitingCommits;

/**
 * Everything written so far, on disk. Calls that come while a sync is under way share the next one, so a call waits for
 * two at most, however many agents call at once. @param {any} store @returns {Promise<void>}
 */
function synced(store) {
  const syncs = SYNCS.get(store) ?? { now: null, next: null };
  SYNCS.set(store, syncs);
  const start = () => {
    syncs.next = null;
    const now = store.flush();
    syncs.now = now;
    return now;
  };
  const next = syncs.next ?? (syncs.now ?? Promise.resolve()).then(start, start); // whoever waited for one that failed hears it
  syncs.next = next;
  return next;
}

/**
 * Waits until what a call wrote is on disk, and gives what its agent is told when that fails, or null. Told as memory
 * changed, the agent was sure of a change that Retry, which loads what the disk has, no longer had. One that
 * wrote nothing, as a read, waits for nothing; a read that wrote what its answer promises says so (saves: read_message’s
 * ask for a review’s pictures, whose answer says a turn comes for them, #2581).
 * @param {any} rt @param {string} name @param {{ saves?: boolean }} [r]  the call’s result @returns {Promise<string | null>}
 */
export async function unsaved(rt, name, r) {
  if ((READ_TOOLS.has(name) && r?.saves !== true) || isSynced(rt.store)) return null;
  try {
    await synced(rt.store);
    return null;
  } catch (e) {
    // A read’s ask goes to agents on hosts too: why the store failed, which can name this computer’s paths, stays here.
    if (READ_TOOLS.has(name)) return 'Postbox couldn’t save what this read asked for, so read it again in a later turn before you count on it.';
    const why = /** @type {Error | null} */ (e)?.message ?? 'Postbox is closing.';
    return `Postbox couldn’t make sure this call’s change was saved, so check that it’s there before you count on it. ${why}`;
  }
}
