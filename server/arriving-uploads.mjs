// The person’s message sent while its files still upload (#2064). Send posts it at once, and each attachment still on
// its way is stored as arriving, by the id the page gave its upload (POST /api/files’s `x-upload-id`). Its agents’
// entries wait in their inboxes (waitsForFile, which Delivery reads), so no agent is woken to read a file that isn’t
// there. The upload’s end settles it in the message, as the stored file or as failed with the reason, and wakes them.
// Every upload ends, so none waits for good: one that stops moving is cut off (http-server.mjs’s BODY_PROGRESS), one
// Postbox never sees begin fails after UNSEEN_MS, and a restart fails those still arriving, since none outlives it.
//
// An upload is its person’s: the one whose page began it, or named it first. Only the request that began it settles it,
// and only their messages can name it. The id is in the message, so anyone who reads the room has it (#1742).

import { PAGE_CHARS } from '../shared/upload-id.mjs';
import { httpError } from './helpers.mjs';
import { storedAttachment, UPLOAD_ID } from './message-attachments.mjs';

/** How long a message waits for an upload it names that hasn’t begun, while its page has no other going, in ms. */
export const UNSEEN_MS = 60_000;
/** How long an upload’s outcome is kept for a message that names it after it ended, in ms. */
const KEPT_MS = 10 * 60_000;

const NEVER_BEGAN = 'The upload never reached Postbox: the page that sent it closed or lost its connection first. Attach the file again.';
const RESTARTED = 'Postbox restarted before the whole file arrived. Attach the file again.';
const STOPPED = 'You stopped this upload.';
const UNSENT = 'The file couldn’t be sent: it was moved or deleted, or the connection dropped. Attach it again.';
const NOT_SAVED = 'Postbox couldn’t save the file when it arrived. Attach the file again.';

/** Whether an attachment is still on its way. @param {any} a */
export const arriving = (a) => a?.kind === 'file' && a.upload === 'arriving';

/**
 * Whether an entry’s message has a file still on its way, so no turn takes it yet (server/delivery.mjs).
 * @param {any} store @param {{ threadId: string, itemId?: string }} e
 */
export const waitsForFile = (store, e) => Boolean(e.itemId && store.pending.item(e.threadId, e.itemId)?.attachments?.some(arriving));

/**
 * What a turn is told of the person’s earlier messages to its agent that wait for a file, which it isn’t given: a later
 * message goes ahead of them, and may be about them. @param {any} store @param {any[]} waiting  the agent’s waiting entries
 * @returns {string[]}
 */
export function stillArriving(store, waiting) {
  const names = waiting
    .filter((e) => waitsForFile(store, e))
    .flatMap((e) => store.pending.item(e.threadId, e.itemId).attachments.filter(arriving))
    .map((a) => a.name);
  if (!names.length) return [];
  return [`[Postbox] The person also sent you a message whose file is still uploading: ${names.join(', ')}. You’re given it once the file arrives.`];
}

/**
 * An upload’s outcome as the attachment shows it: the stored file, or the attachment as it was, failed with the reason.
 * @param {any} a @param {Outcome} outcome
 */
const settled = (a, outcome) =>
  outcome.state === 'landed' ? storedAttachment(outcome.file) : { ...a, upload: 'failed', error: String(outcome.error).slice(0, 300) };

/**
 * @typedef {{ state: 'landed', file: any } | { state: 'failed', error: string, unseen?: boolean }} Outcome  unseen: it never began
 * @typedef {{ threadId: string, itemId: string, sessionIds: string[] }} Named  a message that names it, and the agents it goes to
 * @typedef {{ by: string | undefined, named: Named[], begun?: boolean, since?: number, outcome?: Outcome, timer?: NodeJS.Timeout }} Upload
 *   by: whose it is; begun: Postbox has seen its request; since: when the wait for it began; outcome: how it ended, once it has
 */

/**
 * Whether two uploads are one page’s: its ids start alike (uploads-going.mjs, newUploadId). An id’s own word only says
 * how long to wait, so whose it is counts too. @param {string} id @param {Upload} u @param {string} other @param {Upload} o
 */
const samePage = (id, u, other, o) => u.by === o.by && id.slice(0, PAGE_CHARS) === other.slice(0, PAGE_CHARS);

export class ArrivingUploads {
  /**
   * @param {{ store: any, threads: any, delivery: import('./delivery.mjs').Delivery, gated: (fn: () => void) => unknown,
   *   unseenMs?: number }} deps  gated: runs a timer’s write now, or once the store takes writes again (store-outage.mjs);
   *   unseenMs: for tests, how long an unseen upload is waited for
   */
  constructor({ store, threads, delivery, gated, unseenMs = UNSEEN_MS }) {
    this.store = store;
    this.gated = gated;
    this.threads = threads;
    this.delivery = delivery;
    this.unseenMs = unseenMs;
    /** @type {Map<string, Upload>} each upload by its id, while it arrives and KEPT_MS after it ends */
    this.uploads = new Map();
    store.onReload(() => this.reloaded());
  }

  /**
   * An upload named `id` began (server/upload.mjs). Whether it’s this request’s to settle: not when the id isn’t a
   * page’s shape, is another person’s, or is one a request already began. One given up as never begun begins after all.
   * @param {unknown} id @param {string} [by]  whose request it is
   */
  begin(id, by) {
    if (typeof id !== 'string' || !UPLOAD_ID.test(id)) return false;
    const u = this.uploads.get(id);
    if (u && (u.by !== by || u.begun || (u.outcome && !(u.outcome.state === 'failed' && u.outcome.unseen)))) return false;
    clearTimeout(u?.timer);
    this.uploads.set(id, { by, named: u?.outcome ? [] : (u?.named ?? []), begun: true });
    return true;
  }

  /** The upload landed as this stored file. @param {string} id @param {any} file  its record, as s.files has it */
  landed(id, file) {
    this.settle(new Map([[id, { state: 'landed', file }]]));
  }

  /** The upload ended without its file, for this reason. @param {string} id @param {string} error */
  failed(id, error) {
    this.settle(new Map([[id, { state: 'failed', error }]]));
  }

  /** Whether a message’s files are still on their way, as it’s sent: some haven’t landed or failed. @param {any[]} list  as sentAttachments made them */
  awaited(list) {
    return list.some((a) => arriving(a) && !this.uploads.get(a.uploadId)?.outcome);
  }

  /**
   * The attachments a message stores, once nothing can refuse it (send-message.mjs): one still arriving is the stored
   * file if its upload already landed, failed if it failed or is another person’s, and arriving otherwise.
   * @param {any[]} list  as sentAttachments made them @param {string} [by]  whose message it is
   */
  attached(list, by) {
    return list.map((a) => {
      if (!arriving(a)) return a;
      const u = this.uploads.get(a.uploadId);
      if (u && u.by !== by) return settled(a, { state: 'failed', error: NEVER_BEGAN });
      if (u?.outcome) return settled(a, u.outcome);
      if (!u) this.uploads.set(a.uploadId, { by, named: [] });
      return a;
    });
  }

  /**
   * The message was posted: each of its uploads still arriving settles there when it ends, and one that hasn’t begun is
   * waited for. @param {string} threadId @param {any} item @param {string[]} sessionIds  the agents it goes to
   */
  posted(threadId, item, sessionIds) {
    const now = Date.now();
    for (const a of item.attachments ?? []) {
      const u = arriving(a) ? this.uploads.get(a.uploadId) : undefined;
      if (!u) continue;
      u.named.push({ threadId, itemId: item.id, sessionIds });
      if (!u.begun) this.waitFor(a.uploadId, u, now);
    }
  }

  /**
   * Waits UNSEEN_MS for an upload that hasn’t begun, then fails it, unless its page has another going: a page sends a
   * few at a time, so it may be behind that one, whose end waits for it again (settle). Those waited for from the same
   * moment fail together, so a message is written once however many of its files never came.
   * @param {string} id @param {Upload} u @param {number} [since]
   */
  waitFor(id, u, since = Date.now()) {
    clearTimeout(u.timer);
    u.since = since;
    u.timer = setTimeout(() => this.gated(() => this.giveUp(id, u)), this.unseenMs);
    u.timer.unref();
  }

  /** @param {string} id @param {Upload} u */
  giveUp(id, u) {
    const due = [...this.uploads].filter(([other, o]) => other === id || (!o.begun && !o.outcome && o.since && o.since <= /** @type {number} */ (u.since)));
    const gone = due.filter(([other, o]) => !o.outcome && !this.goingWith(other, o));
    this.settle(new Map(gone.map(([other]) => [other, /** @type {Outcome} */ ({ state: 'failed', error: NEVER_BEGAN, unseen: true })])));
  }

  /** Whether the page this upload is from has another going. @param {string} id @param {Upload} u */
  goingWith(id, u) {
    return [...this.uploads].some(([other, o]) => o.begun && !o.outcome && samePage(id, u, other, o));
  }

  /**
   * Its person stopped an upload, or its page couldn’t send it: settled now, with that reason, since a request that never
   * came, or that only ends, says neither. @param {string} id @param {string} [by] @param {unknown} [why]
   */
  stopped(id, by, why) {
    const u = this.uploads.get(id);
    if (!UPLOAD_ID.test(id) || (u && u.by !== by)) throw httpError(404, 'That upload isn’t one of yours.');
    // One no message names has nothing to settle: its message was refused, or it ended a while ago.
    if (u) this.failed(id, why === 'unsent' ? UNSENT : STOPPED);
    return {};
  }

  /**
   * Uploads ended: settled in every message that names them, and kept a while for one that names them later.
   * @param {Map<string, Outcome>} ends  by the upload’s id
   */
  settle(ends) {
    /** @type {[string, Upload][]} */ const ended = [];
    for (const [id, outcome] of ends) {
      const u = this.uploads.get(id);
      if (!u || u.outcome) continue;
      clearTimeout(u.timer);
      u.outcome = outcome;
      // Forgotten only once writes are open, so a Retry finds it (reloaded).
      u.timer = setTimeout(() => this.gated(() => this.uploads.get(id) === u && this.uploads.delete(id)), KEPT_MS);
      u.timer.unref();
      ended.push([id, u]);
    }
    this.settleNamed(ended);
    const now = Date.now();
    // One that was going made its page’s others wait behind it. One that never began held up none.
    for (const [id, u] of ended)
      if (u.begun)
        for (const [other, w] of this.uploads) if (!w.begun && !w.outcome && w.named.length && samePage(id, u, other, w)) this.waitFor(other, w, now);
  }

  /** Writes how uploads ended into the messages that name them, each message once, and wakes their agents. @param {[string, Upload][]} ended */
  settleNamed(ended) {
    /** @type {Map<string, Named>} */ const messages = new Map();
    for (const [, u] of ended) for (const m of u.named) messages.set(m.itemId, m);
    const outcomes = new Map(ended.map(([id, u]) => [id, /** @type {Outcome} */ (u.outcome)]));
    for (const { threadId, itemId, sessionIds } of messages.values())
      if (this.settleItem(threadId, itemId, (a) => outcomes.get(a.uploadId))) this.gated(() => this.wake(sessionIds));
  }

  /** @param {string[]} sessionIds */
  wake(sessionIds) {
    for (const id of sessionIds) this.delivery.wake(id);
  }

  /**
   * A Retry put back what the disk held (store-retry.mjs), so an end that came while nothing could be saved is written
   * again, before anything that waited starts. A file whose record went with the rest didn’t arrive.
   */
  reloaded() {
    const ended = [...this.uploads].filter(([, u]) => u.outcome);
    for (const [, u] of ended)
      if (u.outcome?.state === 'landed' && !this.store.state.files[u.outcome.file.id]) u.outcome = { state: 'failed', error: NOT_SAVED };
    this.settleNamed(ended);
  }

  /** After a restart, before the inboxes are woken (Delivery’s start, which wakes them): every file still arriving failed. */
  restarted() {
    const failed = /** @type {Outcome} */ ({ state: 'failed', error: RESTARTED });
    for (const [threadId, items] of Object.entries(this.store.state.items))
      for (const item of items) if (item.attachments?.some(arriving)) this.settleItem(threadId, item.id, () => failed);
  }

  /**
   * Settles the message’s arriving attachments that have an outcome. Whether it had any. @param {string} threadId
   * @param {string} itemId @param {(a: any) => Outcome | undefined} outcomeOf
   */
  settleItem(threadId, itemId, outcomeOf) {
    const was = this.store.pending.item(threadId, itemId)?.attachments ?? [];
    const attachments = was.map((/** @type {any} */ a) => {
      const outcome = arriving(a) ? outcomeOf(a) : undefined;
      return outcome ? settled(a, outcome) : a;
    });
    if (attachments.every((/** @type {any} */ a, /** @type {number} */ i) => a === was[i])) return false;
    this.threads.patchItem(threadId, itemId, { attachments });
    return true;
  }
}
