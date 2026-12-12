// The person’s messages with no answer yet, kept in this browser from the press until the server answers, so a page
// closed or crashed in the middle of a send loses none. (The whole browser killed within a minute or so can: it writes
// localStorage to disk late, as it does the drafts kept there.) Each has a key of its own, so two pages open on the
// same Postbox never write over each other’s.
//
// A page holds a Web Lock of its own from when it loads, which the browser lets go of when the page closes or crashes.
// Other pages wait for that lock before they take what it left, and whoever gets it holds it on, so one page at a time
// sends a message. One the server took, unanswered, is sent again with the same id, and stored once (#1138).

/** @typedef {{ threadId: string, text: string, attachments?: any[], clientId: string }} Unsent */

const PREFIX = 'pb-outbox-';
/** Where every unsent message was kept as one list, before each had its own key. */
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
/** @param {Unsent} message @param {string} page */
function write(message, page) {
  try {
    localStorage.setItem(PREFIX + message.clientId, JSON.stringify({ ...message, page, at: Date.now() }));
  } catch {
    // No storage, or none left: the message still goes, from this page alone.
  }
}

/** Keeps a message this page is about to send. One kept already stays as it is. @param {Unsent} message */
export function keepUnsent(message) {
  if (!read(PREFIX + message.clientId)) write(message, PAGE);
}

/** The server answered, so the message is kept no longer. @param {string} clientId */
export function dropUnsent(clientId) {
  try {
    localStorage.removeItem(PREFIX + clientId);
  } catch {}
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
  const asked = new Set([PAGE]);
  const waitFor = (/** @type {string} */ page) => {
    if (asked.has(page)) return;
    asked.add(page);
    whenClosed(page, () => {
      for (const { page: from, at: _at, ...message } of kept()) if (from === page) take(message);
      return untilClosed();
    });
  };
  for (const message of read(LIST_KEY, [])) write({ clientId: crypto.randomUUID(), ...message }, 'the list');
  dropList();
  for (const { page } of kept()) waitFor(page);
  addEventListener('storage', (e) => {
    const page = e.key?.startsWith(PREFIX) && e.newValue && read(e.key)?.page;
    if (page) waitFor(page);
  });
}

function dropList() {
  try {
    localStorage.removeItem(LIST_KEY);
  } catch {}
}
