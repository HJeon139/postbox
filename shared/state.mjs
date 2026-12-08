// The state shape and the reducer, shared by the server’s store and the browser. Every change is an
// event { seq, type, data }; applying the same events in order gives the same state on both sides.

import { addNote, dropNote, takeNotes } from './app-notes.mjs';
import { itemOf, noteReplaced, noteTurn, positionOf } from './item-index.mjs';
import { CLOCK_EVENTS } from './run-clock.mjs';
import { applyTurnArchive } from './state-archive.mjs';
import { ASSET_EVENTS, ownAssetRooms } from './state-assets.mjs';
import { putHost, putHostForget, putHostStatus } from './state-hosts.mjs';
import { addReply } from './state-replies.mjs';
import { foldedStep } from './step-fold.mjs';

/**
 * Records by id with nothing but their own keys (#352). An id comes from a request, a tool call or an agent, and in a
 * plain object constructor, toString or __proto__ would find Object, a method or Object.prototype instead of nothing.
 * @param {Record<string, any>} [entries]
 * @returns {Record<string, any>}
 */
export const map = (entries = {}) => Object.assign(Object.create(null), entries);

export function emptyState() {
  return {
    version: 1,
    seq: 0,
    settings: { theme: 'system' },
    projects: map(),
    personas: map(),
    // The people this Postbox knows (#558): on this computer, the one person, from the account it runs as.
    people: map(),
    boilerplates: map(),
    threads: map(),
    sessions: map(),
    items: map(),
    glossary: map(),
    apps: map(),
    files: map(),
    schedules: map(),
    // Remote hosts agents can run on (#120), each with its settings (shared/remote-settings.mjs).
    hosts: map(),
    // Each host’s connection as the host manager last reported it (#120): { state, failure, welcome, lastHeard }.
    // Live state, like a session’s: the server replaces it at each start, since the link it described is gone.
    hostStatus: map(),
    // Per host, the deleted personas whose memory folder there Postbox still has to remove (#491): [persona id].
    hostForgets: map(),
    // Per host, the stops Postbox asked there for sessions since removed, not yet confirmed (#1796): [{ turn, personaId,
    // unconfirmed, at }]. They hold a deleted persona’s removal there (#1680), and a restart asks them again.
    hostStops: map(),
    // Each backend’s usage of its quota as its harness last reported it (#442, shared/quota-key.mjs’s key): the person’s
    // own figures, for the composer’s quota line. { id, backend, host, status, windows: [{ name, used, resetsAt }], seenAt }.
    quota: map(),
    // The work ledger (#132): per conversation, what its agents’ turns changed, ran and published (shared/work.mjs).
    work: map(),
    // A conversation’s assets (#516 S3, shared/state-assets.mjs): each with its versions, metadata only; the bytes are in
    // assets/ under the data folder. And the hashes committed prunes and erases released, until a load deletes them.
    assets: map(),
    assetReleases: map(),
    // Each room’s index of its assets, which the reducer keeps so a write’s checks look up instead of scanning.
    assetRooms: map(),
    // Each agent's inbox (designs/rooms-at-scale.md, “What an entry is”): per session, its entries in arrival order, each
    // pointing at the item it came from rather than copying it. A session's go with it (removeEntity).
    inbox: map(),
    // What each app published for its agent (#1478, server/app-publish.mjs): { id: the app’s id, data, at }. Private: the
    // agent reads it with read_app, and no page does, so a publish never sends the app’s record, or its data, to a page.
    published: map(),
    // What each app sent its agent without the person’s click (#1488, shared/app-notes.mjs): { id: the app’s id, notes,
    // dropped }. Private, as published is: only the agent’s read_app reads them.
    appNotes: map(),
  };
}

/** A glossary entry. Its key is read first, so missing data throws before anything changes (#609). */
const putGlossary = (s, d) => {
  const { key } = d.entry;
  (s.glossary[d.threadId] ??= map())[key] = d.entry;
};

const putBoilerplate = (s, d) => {
  delete s.boilerplates[d.id];
  s.boilerplates[d.id] = d;
};

/** The collections of records by id: every map() in an empty state. */
const MAPS = Object.entries(emptyState()).flatMap(([k, v]) => (v && typeof v === 'object' && Object.getPrototypeOf(v) === null ? [k] : []));

/** A state read from JSON (a snapshot, /api/state), with its collections and each conversation’s glossary as map()s. */
export function ownState(s) {
  for (const c of MAPS) s[c] = map(s[c] ?? {});
  for (const c of LAZY_STATE_KEYS) if (s[c]) s[c] = map(s[c]);
  for (const t of Object.keys(s.glossary)) s.glossary[t] = map(s.glossary[t]);
  ownAssetRooms(s);
  return s;
}

/**
 * Which keys of the state reach the page (designs/architecture/security-boundaries.md, “What reaches the browser”). Every key of
 * emptyState() is in exactly one list (tests/public-state.test.mjs): a new collection reaches the page only by being
 * listed as public, and can’t vanish from it unseen.
 */
export const PUBLIC_STATE_KEYS = Object.freeze([
  'version',
  'seq',
  'settings',
  'projects',
  'personas',
  // Each person’s name and the profile they saved. Every person of a Postbox sees every other’s, by the owner’s
  // decision (25 November 2026): a Postbox is one trusting team, and a private room is one without human members.
  'people',
  'boilerplates',
  'threads',
  'sessions',
  'items',
  'glossary',
  'apps',
  'files',
  'schedules',
  'hosts',
  'hostStatus',
  'hostForgets',
  // Turn and persona ids, which the sessions’ own stops (remoteTurn.stopping) show the page already.
  'hostStops',
  // The person’s own usage figures, which reach only their page on this computer (designs/architecture/adapters.md).
  'quota',
  'work',
  // Metadata only, like files: names, sizes, hashes and authors, never an asset’s contents (#516 S3).
  'assets',
  'assetReleases',
  'assetRooms',
  // Ids, states and times, and only the own text of an entry with no item (a check, an event, a notice), which reach
  // the page today as items and events: the sender sees each entry's state (designs/rooms-at-scale.md, “Delivery”).
  'inbox',
  // Each agent’s run clock, by session (shared/run-clock.mjs): budgets and server times. A key only once a clock has
  // started, which only a Postbox run with POSTBOX_RUN_CLOCK=1 can do (#1526), so no other state carries it.
  'clocks',
]);
/** The keys a state has only once an event makes them, so a state without one carries nothing for it (#1526). */
export const LAZY_STATE_KEYS = Object.freeze(['clocks']);
// What apps published for their agents (#1478): read only by read_app, so no page is sent a copy of each publish.
// And the notes apps sent them without a click (#1488), read only by read_app too.
export const PRIVATE_STATE_KEYS = Object.freeze(['published', 'appNotes']);

/** The names the event stream gives its own frames (server/live-streams.mjs). None is ever an event type. */
export const STREAM = Object.freeze({ cursor: 'cursor', status: 'status', epoch: 'epoch', resync: 'resync', header: 'header', live: 'live' });
export const RESERVED = Object.freeze(Object.values(STREAM));

/** Calls f with the item an event names, if it's there, its list and its place. */
const withItem = (s, d, f) => {
  const list = s.items[d.threadId];
  const p = list ? positionOf(list, d.id) : -1; // O(1), through the index (shared/item-index.mjs, #712b)
  if (p >= 0) f(list[p], list, p);
};

const put = (/** @type {string} */ key) => (/** @type {any} */ s, /** @type {any} */ d) => {
  s[key][d.id] = d;
};

/**
 * Every event type: how the reducer applies it, and whether the page may see it. The reducer, the server’s projection
 * (server/public-state.mjs) and the page’s stream listeners (app/js/client.mjs) all read this one table, so a type the
 * reducer applies has said whether it reaches the browser. Events carry whole objects for upserts, and small patches
 * for items and sessions (session.patch). A new type, or a change to what a stored event means, raises DATA_FORMAT
 * (server/store-format.mjs, #683): an older Postbox can’t replay it.
 * @type {Readonly<Record<string, { apply: (s: any, d: any) => void, public: boolean }>>}
 */
export const EVENTS = Object.freeze({
  settings: { apply: (s, d) => Object.assign(s.settings, d), public: true },
  project: { apply: put('projects'), public: true },
  persona: { apply: put('personas'), public: true },
  person: { apply: put('people'), public: true },
  boilerplate: { apply: putBoilerplate, public: true },
  thread: { apply: put('threads'), public: true },
  session: { apply: put('sessions'), public: true },
  // Only a session’s changed fields, with the ones it unsets by name, since JSON drops an undefined (designs/508, “Store
  // events”). A patch makes a new object, as a whole session did, so a reference to the old one still reads as it was;
  // a patch for a session that’s gone changes nothing.
  'session.patch': {
    apply: (s, d) => {
      if (s.sessions[d.id]) s.sessions[d.id] = patchSession(s.sessions[d.id], d);
    },
    public: true,
  },
  // One kept reply of a host turn (#2083, shared/state-replies.mjs), so it logs only itself.
  'session.reply': { apply: addReply, public: true },
  app: { apply: put('apps'), public: true },
  // What an app published for its agent (#1478): kept apart from the app, and private, as PRIVATE_STATE_KEYS says.
  'app.publish': { apply: put('published'), public: false },
  // A note an app sent its agent that started no turn, one past the cap, and the agent reading them (#1488): private,
  // as app.publish is.
  'app.note': { apply: addNote, public: false },
  'app.notes.dropped': { apply: dropNote, public: false },
  'app.notes.read': { apply: takeNotes, public: false },
  file: { apply: put('files'), public: true },
  schedule: {
    apply: (s, d) => {
      if (d.removed) delete s.schedules[d.id];
      else s.schedules[d.id] = d;
    },
    public: true,
  },
  glossary: { apply: putGlossary, public: true },
  'item.add': { apply: (s, d) => (s.items[d.threadId] ??= []).push(d.item), public: true },
  'item.patch': { apply: (s, d) => withItem(s, d, (it, list, p) => applyItemPatch(it, d, list, p)), public: true },
  'item.move': { apply: moveItem, public: true },
  'item.text': { apply: (s, d) => withItem(s, d, (it) => (it.text = (it.text ?? '') + d.text)), public: true },
  'work.add': { apply: (s, d) => ((s.work ??= map())[d.convId] ??= []).push(d.entry), public: true },
  'work.patch': { apply: patchWork, public: true },
  'entry.add': { apply: (s, d) => (s.inbox[d.sessionId] ??= []).push(d.entry), public: true },
  'entry.patch': { apply: patchEntry, public: true },
  'entry.put': { apply: putEntry, public: true },
  // An old turn’s summary in place of its entries, and its replies’ step counts (#305, shared/state-archive.mjs).
  'turn.archive': { apply: applyTurnArchive, public: true },
  remove: { apply: removeEntity, public: true },
  // Transient: shown as a toast, nothing to store.
  notify: { apply: () => {}, public: true },
  host: { apply: putHost, public: true },
  'host.status': { apply: putHostStatus, public: true },
  'host.forget': { apply: putHostForget, public: true },
  quota: { apply: put('quota'), public: true },
  ...ASSET_EVENTS,
  ...CLOCK_EVENTS,
});

// Each entry too, so no code can make a type private or public at run time.
for (const entry of Object.values(EVENTS)) Object.freeze(entry);

/** The event types the page hears: every public entry of EVENTS. */
export const PUBLIC_EVENT_TYPES = Object.freeze(Object.keys(EVENTS).filter((t) => EVENTS[t].public));

/** The reducer: applies one event through its entry in EVENTS. A type with no entry is a programming error. */
export function apply(s, type, d) {
  const entry = Object.hasOwn(EVENTS, type) ? EVENTS[type] : undefined;
  if (!entry) throw new Error(`Unknown store event “${type}”.`);
  entry.apply(s, d);
}

// An item brought to the newest point (#49, #92): a stub takes its old place, and the item itself, with its id, goes
// last, so whatever names it (an answer, a needs-you, an app) still finds the one live copy.
function moveItem(s, d) {
  const list = s.items[d.threadId];
  const i = list ? positionOf(list, d.id) : -1;
  if (i < 0) return;
  const [it] = list.splice(i, 1, d.stub);
  noteReplaced(list, i);
  // The stub is indexed under a turn of its own, as noteReplaced tells the id index (#2113). No stub carries one today
  // (carriedList in shared/work.mjs gives it workTurn), but the turn index’s random test found the case, and the call
  // keeps the index exact for any stub. The item’s old turn keeps this position, which fails the read check and is skipped.
  noteTurn(list, i);
  list.push(Object.assign(it, d.patch));
}

// Found through the list’s index, as an item is (item-index.mjs), not by walking the conversation’s work: every step an
// agent takes patches an entry, and a walk cost each one the room’s whole history (#2083). A work list only grows, and an
// archived turn’s summary comes as a new list (state-archive.mjs), so the index holds.
function patchWork(s, d) {
  const e = itemOf(s.work?.[d.convId] ?? [], d.id);
  if (e) Object.assign(e, d.patch);
}

function removeEntity(s, d) {
  if (d.kind === 'thread') {
    delete s.threads[d.id];
    delete s.items[d.id];
    delete s.glossary[d.id];
    if (s.work) delete s.work[d.id];
  }
  const kept = { session: 'sessions', app: 'apps', persona: 'personas', project: 'projects', quota: 'quota' }[d.kind];
  if (kept) delete s[kept][d.id];
  if (d.kind === 'app' && s.published) delete s.published[d.id];
  if (d.kind === 'app' && s.appNotes) delete s.appNotes[d.id];
  // Deleting a session deletes its entries; the messages they came from stay (designs/rooms-at-scale.md, “What an entry is”).
  if (d.kind === 'session') delete s.inbox[d.id];
  // And its run clock, where there are any (shared/run-clock.mjs).
  if (d.kind === 'session') delete s.clocks?.[d.id];
}

/**
 * Writes one of a session's entries whole, in its place or added: a change that brings an entry back from delivered,
 * which a page has dropped (shared/inbox-page.mjs), so a patch would find nothing there.
 */
function putEntry(s, d) {
  const { id } = d.entry; // read first, so missing data throws before anything changes (#609)
  const list = (s.inbox[d.sessionId] ??= []);
  const at = list.findIndex((/** @type {any} */ x) => x.id === id);
  if (at >= 0) list[at] = d.entry;
  else {
    // Where it arrived, as the server’s list keeps entries: by time, then by arrival within a millisecond (#733).
    const later = (/** @type {any} */ x) => x.at > d.entry.at || (x.at === d.entry.at && (x.seq ?? 0) > (d.entry.seq ?? 0));
    const before = list.findIndex(later);
    list.splice(before < 0 ? list.length : before, 0, d.entry);
  }
}

/** Sets fields on one of a session's entries, if it's there. */
function patchEntry(s, d) {
  const e = s.inbox[d.sessionId]?.find((/** @type {any} */ x) => x.id === d.id);
  if (e) Object.assign(e, d.patch);
}

/**
 * The session a session.patch leaves, as a new object: the session with the patch’s fields set, and the fields it
 * unsets deleted. The one place that defines what a patch means, so every reader of the log (the reducer, the checks’
 * history in tools/uat/room-events.mjs, the UAT runner’s tools/uat/run-files.mjs) reads a patch the same way.
 * @param {Record<string, any>} se  the session as it is
 * @param {{ patch?: Record<string, any>, unset?: string[] }} d  the event’s data
 */
export function patchSession(se, d) {
  const next = { ...se, ...d.patch };
  for (const k of d.unset ?? []) delete next[k];
  return next;
}

/**
 * Apply an ordinary item patch, or one activity step without repeating its accumulated list (#452), or fold a finished
 * turn's steps to what it keeps (shared/step-fold.mjs).
 */
function applyItemPatch(item, data, list, p) {
  if (data.foldSteps && item.activity?.steps) item.activity = { ...item.activity, steps: item.activity.steps.map(foldedStep) };
  if (data.activityStep) {
    const steps = (item.activity ??= { steps: [] }).steps;
    const index = steps.findIndex((step) => step.id === data.activityStep.id);
    if (index < 0) steps.push(data.activityStep);
    else steps[index] = { ...steps[index], ...data.activityStep };
  }
  if (data.patch) Object.assign(item, data.patch);
  // A patch that sets turnId tells the turn index (#2113), as a move tells the id index.
  if (data.patch && Object.hasOwn(data.patch, 'turnId')) noteTurn(list, p);
}
