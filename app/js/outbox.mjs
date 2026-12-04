// The outbox (#427, #1126, #1138): the person’s messages on their way to the server. One the browser couldn’t send is
// kept and tried again on its own, with the id the server stores one message by. Moved from thread.mjs.

import { api, client } from './client.mjs';
import { say, toast } from './ui.mjs';

// Messages typed while offline. Kept in localStorage so a reload doesn’t lose them, and sent whenever the
// connection returns, whether or not a composer is open.
const OUTBOX_KEY = 'pb-outbox';
export const outbox = (() => {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '[]');
  } catch {
    return [];
  }
})();
const saveOutbox = () => {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox));
  } catch {}
};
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
function retrySoon() {
  if (retryTimer || client.connection !== 'open' || navigator.onLine === false) return;
  const delay = RETRY_MS[retries] ?? SLOW_RETRY_MS;
  retries++;
  retryTimer = window.setTimeout(() => {
    retryTimer = 0;
    flushOutbox();
  }, delay);
}

/**
 * Sends the person’s message. `clientId` names it for the server, which stores one message per id, so a try sent again
 * after its response was lost isn’t posted twice (#1138): the outbox keeps it with the message.
 */
export async function sendMessage(threadId, text, attachments = [], { sendNow = false, clientId = crypto.randomUUID() } = {}) {
  try {
    const r = await api(`/api/threads/${threadId}/messages`, { text, attachments, sendNow, clientId });
    if (r.queued) say('Queued. It sends when the agent finishes.');
    retries = 0;
    return true;
  } catch (e) {
    if (e.offline) {
      outbox.push({ threadId, text, attachments, clientId });
      saveOutbox();
      retrySoon(); // first, so the repaint knows which try comes next
      client.emit({ type: 'outbox' });
      return true;
    }
    toast({ title: 'Your message didn’t send', text: e.message, level: 'blocking' });
    return false;
  }
}

/** What the outbox waits on: the connection, a quick try, or the slow tries, past the quick ones. */
export function outboxWait() {
  if (client.connection !== 'open' || navigator.onLine === false) return 'connection';
  return retries > RETRY_MS.length ? 'slow' : 'soon';
}
/**
 * Sends the outbox now, in place of the pending try: Send now, past the quick tries, or a connection that opened,
 * which also counts the tries from the first (`fresh`).
 */
export function sendOutboxNow({ fresh = false } = {}) {
  window.clearTimeout(retryTimer);
  retryTimer = 0;
  if (fresh) retries = 0;
  flushOutbox();
}

export function flushOutbox() {
  const items = outbox.splice(0);
  saveOutbox();
  for (const m of items) void sendMessage(m.threadId, m.text, m.attachments, { clientId: m.clientId });
  if (items.length) client.emit({ type: 'outbox' });
}
