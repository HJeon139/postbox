// The outbox (#427, #1126, #1138): the person’s messages on their way to the server. One the browser couldn’t send is
// kept and tried again on its own, with the id the server stores one message by.

import { client, itemIn } from './client.mjs';
import { putBack } from './draft-back.mjs';
import { heard } from './go-when-there.mjs';
import { beyondItem } from './item-ranges.mjs';
import { dropUnsent, keepUnsent, takeUnsent } from './outbox-store.mjs';
import { UPDATE_WAIT } from './queue-row-text.mjs';
import { ask } from './requests.mjs';
import { inOrder } from './send-chain.mjs';
import { say, toast } from './ui.mjs';
import { asItIsNow } from './uploads-going.mjs';

/**
 * What has left a composer and isn’t in its conversation yet (#2102): each shows as a row there from the press, so the
 * press is answered on the page in its own frame, however long the server takes. A message, or a `/` or `!` line.
 * `again` marks one on its way when Send now was pressed: if it fails, it’s tried again at once.
 * @type {{ threadId: string, text: string, attachments?: any[], sending: true, again: boolean, line?: boolean }[]}
 */
export const sending = [];
/** Whether a `/` or `!` line is on its way: its words are in its row alone until it’s answered. */
export const linesOnTheirWay = () => sending.some((row) => row.line);
/** How long a sent message’s row waits for the message itself to reach the page, when the stream is late or held. */
const SHOWN_MS = 10_000;

/** A row for what’s on its way, shown now. @param {string} threadId @param {string} text @param {any[]} [attachments] */
function going(threadId, text, attachments = []) {
  const row = { threadId, text, attachments, sending: /** @type {const} */ (true), again: false };
  sending.push(row);
  client.emit({ type: 'outbox' });
  return row;
}
/** The row goes: its message is on the page, or it went back to the composer. @param {(typeof sending)[number]} row */
function gone(row) {
  const at = sending.indexOf(row);
  if (at < 0) return;
  sending.splice(at, 1);
  client.emit({ type: 'outbox' });
}
/**
 * Whether the page has a posted message, or never will: its conversation isn’t open here, or it was added past the range
 * the page holds (item-ranges.mjs, keepBeyond). @param {string} threadId @param {string} itemId
 */
const onPage = (threadId, itemId) => !client.open.has(threadId) || !!itemIn(threadId, itemId) || !!beyondItem(client.ranges.get(threadId), threadId, itemId);

/**
 * Runs a `/` or `!` line that goes to the server, with its row shown from the press until the answer (#2102). Its
 * request holds no control (ask, client.mjs), as a message’s doesn’t: the composer has handed the line off. Resolves
 * what `run` does: whether it went. @param {string} threadId @param {string} text @param {() => Promise<boolean>} run
 */
export async function handOff(threadId, text, run) {
  const row = Object.assign(going(threadId, text), { line: true });
  try {
    return await run();
  } finally {
    gone(row);
  }
}

/**
 * Messages whose last try failed, waiting for the next one. Each is also kept in the browser from its press until the
 * server answers (outbox-store.mjs), so neither a reload nor a page closed in the middle of a send loses it, and it’s
 * sent whenever the connection returns, whether or not a composer is open.
 * @type {import('./outbox-store.mjs').Unsent[]}
 */
export const outbox = [];
// A fresh connection is when a send is likeliest to work, so it starts the tries again from the quick ones.
client.on((ch) => {
  if (ch.type === 'connection' && client.connection === 'open') sendOutboxNow({ fresh: true });
});

// A send can fail while the stream stays open: Firefox doesn’t retry a POST on a keep-alive connection the server
// has closed, and no reconnect follows to send the outbox (#1126). So, while the stream is open and the browser
// online, it’s sent again: quickly a few times, then every 30 s, on its own, since sending it needs nothing from the
// person. Offline, it waits for the connection, which sends it when it’s back.
const RETRY_MS = [1000, 2000, 4000, 8000];
const SLOW_RETRY_MS = 30_000;
let retryTimer = 0;
let retries = 0;
const connected = () => client.connection === 'open' && navigator.onLine !== false;
function retrySoon() {
  if (retryTimer || !connected()) return;
  const delay = RETRY_MS[retries] ?? SLOW_RETRY_MS;
  retries++;
  retryTimer = window.setTimeout(() => {
    retryTimer = 0;
    flushOutbox();
  }, delay);
}

/** An attachment as a try sends it: the file its upload has become since, if it has (#2064). @param {any} a */
const asSent = (a) => {
  const now = asItIsNow(a);
  return now?.fileId ? now : a;
};

/**
 * Sends the person’s message. `clientId` names it for the server, which stores one message per id, so a try sent again
 * after its response was lost isn’t posted twice (#1138): the outbox keeps it with the message. It shows as being sent
 * from the call until the page has the message (#2102); one the server refuses goes back to its composer’s draft.
 */
export async function sendMessage(threadId, text, attachments = [], { sendNow = false, clientId = String(crypto.randomUUID()) } = {}) {
  keepUnsent({ threadId, text, attachments, clientId });
  const row = going(threadId, text, attachments);
  /** @type {string | null} the posted message’s id, once the server has it */
  let posted = null;
  try {
    // With no control held (ask): the composer has emptied itself, so its Send takes the next message at once. And one
    // after another for a conversation (send-chain.mjs), so two sent quickly post in the order they were sent. One
    // that fails offline leaves the chain for the outbox, and a later one may post ahead of it.
    const r = await inOrder(`send ${threadId}`, () =>
      ask(`/api/threads/${threadId}/messages`, { text, attachments: attachments.map(asSent), sendNow, clientId }),
    );
    dropUnsent(clientId);
    posted = r.item?.id ?? null;
    const uploads = r.item?.attachments?.some((/** @type {any} */ a) => a.upload === 'arriving');
    if (r.queued && r.finishing) say(`Queued. ${UPDATE_WAIT}`);
    else if (r.queued) say(uploads ? 'Sent. The agent gets it once its files arrive.' : 'Queued. It sends when the agent finishes.');
    retries = 0;
    return true;
  } catch (e) {
    if (e.offline) {
      outbox.push({ threadId, text, attachments, clientId });
      if (row.again && connected()) sendOutboxNow();
      else retrySoon(); // first, so the repaint knows which try comes next
      return true;
    }
    const gone = putBack(threadId, text, attachments);
    const lost = gone.length ? ` ${gone.join(', ')} didn’t finish uploading, so attach ${gone.length > 1 ? 'them' : 'it'} again.` : '';
    toast({ title: 'Your message didn’t send', text: `${e.message}${lost}`, level: 'blocking' });
    dropUnsent(clientId); // once its draft is kept
    return false;
  } finally {
    // Answered, the row stays until the stream brings the message: a store holding events for a snapshot answers first.
    const id = posted;
    if (id) void heard(() => onPage(threadId, id), SHOWN_MS).then(() => gone(row));
    else gone(row);
  }
}

/** What the outbox waits on: the connection, a quick try, or the slow tries, past the quick ones. */
export function outboxWait() {
  if (!connected()) return 'connection';
  return retries > RETRY_MS.length ? 'slow' : 'soon';
}
/**
 * Send now, past the quick tries. A message on its way isn’t in the outbox, so the press is kept with it: it isn’t sent
 * twice at once, and if this try fails the next goes at once, not 30 s later.
 */
export function pressSendNow() {
  for (const row of sending) row.again = true;
  sendOutboxNow();
}

/**
 * Sends the outbox now, in place of the pending try: Send now, or a connection that opened, which also counts the tries
 * from the first (`fresh`).
 */
function sendOutboxNow({ fresh = false } = {}) {
  window.clearTimeout(retryTimer);
  retryTimer = 0;
  if (fresh) retries = 0;
  flushOutbox();
}

export function flushOutbox() {
  const items = outbox.splice(0);
  for (const m of items) void sendMessage(m.threadId, m.text, m.attachments, { clientId: m.clientId });
  if (items.length) client.emit({ type: 'outbox' });
}

// What another page left unanswered, closed in the middle of a send: sent now, or once the connection opens.
takeUnsent((message) => {
  outbox.push(message);
  if (connected()) sendOutboxNow();
  else if (client.state) client.emit({ type: 'outbox' });
});
