// Unanswered messages kept in localStorage until the server answers (designs/architecture/front-end.md, “A press shows
// at once”, #1138). Per-message keys avoid cross-tab overwrites, and a per-page Web Lock lets only one open page retry
// a closed page’s entries under their original client id. A browser without navigator.locks gives no such guard: each
// page takes the others’ entries at once.

/** @typedef {{ threadId: string, text: string, attachments?: any[], clientId: string }} Unsent */

const PREFIX = 'pb-outbox-';
/** Where an earlier version kept every unsent message, as one list. Its messages stay there until they’re answered. */
const LIST_KEY = 'pb-outbox';
/** Names this page as the one that sends a message. */
const PAGE = crypto.randomUUID();
const untilClosed = () => new Promise(() => {});

/** Runs `then` once no open page holds this one’s messages. @param {string} page @param {() => unknown} then */
function whenClosed(page, then) {
  if (navigator.locks) void navigator.locks.request(`pb-outbox ${page}`, then);
  else then();
}
whenClosed(PAGE, untilClosed);

/** @param {string} key @param {any} [missing] */
function read(key, missing = null) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? missing;
  } catch {
    return missing;
  }
}

/** When this page last kept a message. The next is later, even within one millisecond, so their order holds. */
let lastAt = 0;
/** The messages this page has to get an answer for, by id. @type {Set<string>} */
const unanswered = new Set();
/** Whether a message with no answer yet is in this page alone, since the browser didn’t keep it. */
export const unkeptMessages = () => [...unanswered].some((clientId) => !listed.has(clientId) && !read(PREFIX + clientId));

/** Keeps a message this page is about to send. One kept already stays as it is. @param {Unsent} message */
export function keepUnsent(message) {
  const key = PREFIX + message.clientId;
  unanswered.add(message.clientId);
  if (listed.has(message.clientId) || read(key)) return;
  lastAt = Math.max(Date.now(), lastAt + 1);
  try {
    localStorage.setItem(key, JSON.stringify({ ...message, page: PAGE, at: lastAt }));
  } catch {
    // No storage, or none left: the message still goes, from this page alone.
  }
}

/** The server answered, so the message is kept no longer. @param {string} clientId */
export function dropUnsent(clientId) {
  unanswered.delete(clientId);
  try {
    if (listed.has(clientId)) dropListed(clientId);
    else localStorage.removeItem(PREFIX + clientId);
  } catch {}
}

/** The place in the earlier version’s list of each message this page took from it. @type {Map<string, number>} */
const listed = new Map();
/** A listed message’s id. One kept before messages had ids is named by its place, so every try of it has the same id. */
const listedId = (/** @type {any} */ message, /** @type {number} */ i) => message.clientId ?? `list ${i} ${message.text}`;

/** Takes the earlier version’s list, in its order. It isn’t moved, which could fail partway with the storage full. */
function takeList(/** @type {(message: Unsent) => void} */ take) {
  for (const [i, message] of read(LIST_KEY, []).entries()) {
    if (!message.threadId) continue; // answered
    const clientId = listedId(message, i);
    listed.set(clientId, i);
    take({ ...message, clientId });
  }
}
/** Empties an answered message’s place, so the others keep theirs, and the list goes with its last message. */
function dropListed(/** @type {string} */ clientId) {
  const i = /** @type {number} */ (listed.get(clientId));
  const list = read(LIST_KEY, []);
  // A tab still running the earlier version may have written the list anew.
  if (list[i]?.threadId && listedId(list[i], i) === clientId) list[i] = {};
  if (list.some((/** @type {any} */ m) => m.threadId)) localStorage.setItem(LIST_KEY, JSON.stringify(list));
  else localStorage.removeItem(LIST_KEY);
}

/** Every message kept, by any page, in the order they were sent. @returns {(Unsent & { page: string, at: number })[]} */
function kept() {
  try {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
    return keys
      .map((key) => read(key))
      .filter(Boolean)
      .sort((a, b) => a.at - b.at);
  } catch {
    return [];
  }
}

/**
 * Gives this page the messages other pages leave unanswered, once each has closed: those that closed before, and those
 * open now or later. @param {(message: Unsent) => void} take
 */
export function takeUnsent(take) {
  /** @type {Set<string>} */
  const asked = new Set([PAGE]);
  const waitFor = (/** @type {string} */ page) => {
    if (asked.has(page)) return;
    asked.add(page);
    whenClosed(page, () => {
      for (const { page: from, at: _at, ...message } of kept()) if (from === page) take(message);
      return untilClosed();
    });
  };
  if (read(LIST_KEY))
    whenClosed('the list', () => {
      takeList(take);
      return untilClosed();
    });
  for (const { page } of kept()) waitFor(page);
  addEventListener('storage', (e) => {
    const page = e.key?.startsWith(PREFIX) && e.newValue && read(e.key)?.page;
    if (page) waitFor(page);
  });
}
