// Apps (designs/architecture/services.md, “Apps”): agents’ apps, the blocks they show and update, and the comments on a
// review. Its modules take the service, never the runtime.

import { retireApp } from './app-retire.mjs';
import { reviseReviews, threadsOfReviews, wouldRevise } from './app-review.mjs';
import { appCheck, appCodeOf, appEvent, appFile, appOf, appQuery, appState, registerApp, showApp, updateApp } from './apps.mjs';
import { NEEDS_TURN } from './background-period.mjs';
import { diagramsFirst } from './block-diagrams.mjs';
import { showBlock, takenToShow } from './block-show.mjs';
import { unreadAnswer } from './block-unread.mjs';
import { answerDelivered, invalidUpdate, updateBlock } from './block-update.mjs';
import { stoppedSince } from './review-change.mjs';
import { reviewBlock } from './review-comments.mjs';
import { personAnswer } from './review-person.mjs';
import { ReviewStore } from './review-store.mjs';

/** @typedef {import('./agent-files.mjs').AppFile} AppFile */
/** @typedef {{ turn: any, se: () => any, threadId: () => string, endSegment: () => void }} TurnAt  where a tool acts, as toolsFor makes it */

export class Apps {
  /**
   * @param {{ store: import('./store.mjs').Store, bus: import('./bus.mjs').Bus, threads: import('./threads.mjs').Threads,
   *           sessions: { get: (id: string) => any, pendingIn: (threadId: string) => any[] }, personas: { forSession: (se: any) => any },
   *           assets: { blobs: any, search: (room: string, args: any) => Promise<any>, listText: (room: string) => Promise<any> },
   *           running: { all: () => any[], turnOf: (sessionId: string) => any, closing: boolean },
   *           checks: { lint: (sessionId: string, turnId: string|null|undefined, problems: any[]) => unknown },
   *           delivery: { send: (entry: any) => unknown, waiting: (sessionId: string) => any[], takenBy: (sessionId: string, turnId: string) => any[],
   *             deliveredNow: (entries: any[]) => unknown },
   *           turns: { takeQueued: (sessionId: string, carries: (message: any) => boolean) => any[] },
   *           send: (sessionId: string, message: any, opts: { threadId: string, itemId?: string }) => unknown,
   *           narrator: { speak: (args: any) => any } | null, config: { imageOrigins: string[] } }} deps
   *   delivery: the inbox, which a review of a block reaches its author through (designs/rooms-at-scale.md, “What an
   *   entry is”). send: any other message for an agent (the port; designs/architecture/services.md, “The services”),
   *   which the root binds to the runtime’s deliver until an app’s event is an entry too. turns: takes an answer’s
   *   message out of a live turn’s queue once the agent was given it another way (#1810), as only Turns writes it. narrator: speaks for an app that asks, or null where it isn’t installed.
   */
  constructor({ store, bus, threads, sessions, personas, assets, running, checks, delivery, turns, send, narrator, config }) {
    this.store = store;
    /** The reviews’ comments, and the turns their changes take. */
    this.reviews = new ReviewStore(store);
    this.bus = bus;
    this.threads = threads;
    this.sessions = sessions;
    this.personas = personas;
    this.assets = assets;
    this.running = running;
    this.checks = checks;
    this.delivery = delivery;
    this.turns = turns;
    this.send = send;
    this.narrator = narrator;
    this.config = config;
    /** @type {Map<string, Set<(check: any) => void>>} show_app / update_app replies waiting for a version’s check (#337) */
    this.waiting = new Map();
  }

  // ── Apps ───────────────────────────────────────────────────────────────────────────

  /** An app the agent showed, at v1, pending its check. @param {string} sessionId @param {any} block @param {string} itemId @param {string} [threadId] @param {AppFile[]} [files] */
  register(sessionId, block, itemId, threadId, files) {
    registerApp(this, sessionId, block, itemId, threadId, files);
  }

  /** show_app: a new app, or a new version of the agent’s own. @param {string} sessionId @param {any} tools @param {any} args @param {{ files?: AppFile[] }} [given] */
  showApp(sessionId, tools, args, given) {
    return showApp(this, sessionId, tools, args, given);
  }

  /**
   * update_app: a new version of the agent’s app, brought to the newest point; with new code, each open review of it is
   * revised in the same write (app-review.mjs), which between turns is refused.
   * @param {string} sessionId @param {any} turn @param {() => string} threadId @param {() => void} endSegment @param {any} args @param {{ files?: AppFile[] }} [given]
   * @param {any} [period]  between turns, the background period the call writes in (background-period.mjs)
   */
  updateApp(sessionId, turn, threadId, endSegment, args, given, period = null) {
    const update = (/** @type {import('./app-review.mjs').Read | null} */ read) => {
      // Revising a review asks its reviewers again, which between turns needs a turn, as a block that asks does
      // (background-period.mjs): refused before anything is written, so the app and its review stay as they were.
      if (period && wouldRevise(this, sessionId, args)) return { ok: false, message: NEEDS_TURN };
      const was = appCodeOf(this, args.id);
      const r = updateApp(this, sessionId, turn, threadId, endSegment, args, given, period);
      if (!r.ok || appCodeOf(this, args.id) === was) return r;
      return { ...r, message: r.message + reviseReviews(this, args.id, { turn, threadId, endSegment }, read) };
    };
    const reading = threadsOfReviews(this, this.store.pending.app(args.id));
    if (!reading) return update(null);
    // A review whose comments can’t be read is still revised: its app’s new code doesn’t wait on them.
    return reading.catch(() => new Map()).then((read) => stoppedSince(turn, period) ?? update(read));
  }

  /** retire_app: the agent’s app shows as one line, and app.retired is signaled. @param {string} sessionId @param {any} args */
  retire(sessionId, args) {
    return retireApp(this, sessionId, args);
  }

  /** The browser’s check of a version, as its page reports it: { version, problems }. @param {string} appId @param {any} report */
  appCheck(appId, report) {
    return appCheck(this, appId, report);
  }

  /**
   * An event an app sends in the person’s voice, for their click: it starts its agent’s turn.
   * @param {string} appId @param {string} action @param {object} values @param {{ now?: number }} [opts]
   */
  appEvent(appId, action, values, opts) {
    return appEvent(this, appId, action, values, opts);
  }

  /** The app’s saved state. @param {string} appId @param {unknown} state */
  appState(appId, state) {
    appState(this, appId, state);
  }

  /** A host tool an app asks for. @param {string} appId @param {string} tool @param {any} args */
  appQuery(appId, tool, args) {
    return appQuery(this, appId, tool, args);
  }

  /** A data file of an app’s version. @param {string} appId @param {string} name @param {number} [v] */
  appFile(appId, name, v) {
    return appFile(this, appId, name, v);
  }

  /** The app an item shows, on the app’s own item. @param {any} it */
  appOf(it) {
    return appOf(this, it);
  }

  // ── Blocks ─────────────────────────────────────────────────────────────────────────

  /**
   * show_block: a block, or an app. @param {string} sessionId @param {TurnAt & { tools: any }} at @param {{ block: any }} args
   * @param {{ files?: AppFile[], held?: boolean }} [given]
   */
  showBlock(sessionId, at, args, given) {
    const sendable = () => takenToShow(this, at, args?.block).ok;
    return diagramsFirst('show_block', args?.block, { ...this.#drawn(at), sendable }, () => showBlock(this, sessionId, at, args, given));
  }

  /** update_block: a new revision, an outcome or a withdrawal. @param {string} sessionId @param {{ block: any }} args @param {TurnAt} at @param {any} [given] */
  updateBlock(sessionId, args, at, given) {
    const sendable = () => !invalidUpdate(this, args?.block, given);
    return diagramsFirst('update_block', args?.block, { ...this.#drawn(at), sendable }, () => updateBlock(this, sessionId, args, at, given));
  }

  /**
   * What a block’s diagram check reads (block-diagrams.mjs, #2975): whether Postbox is closing, and, once it has parsed,
   * whether the call’s turn was stopped, or its background period ended. @param {TurnAt & { period?: any }} at
   */
  #drawn(at) {
    return { closing: () => Boolean(this.running.closing), late: () => stoppedSince(at.turn, at.period) };
  }

  /** An answer is read once its event starts a turn (#123). @param {string} threadId @param {any} message */
  answerDelivered(threadId, message) {
    answerDelivered(this, threadId, message);
  }

  /** update_block’s refusal over an answer the agent hasn’t read. @param {string} sessionId @param {string} threadId @param {any} it @param {boolean} [outcome] */
  unreadAnswer(sessionId, threadId, it, outcome) {
    return unreadAnswer(this, sessionId, threadId, it, outcome);
  }

  // ── Reviews ────────────────────────────────────────────────────────────────────────

  /**
   * review_block: another agent comments on a review. @param {string} sessionId @param {any} args
   * @param {import('./review-comments.mjs').Pictures} [pictures]  whether it had the review’s pictures, kept with a verdict (#2581)
   */
  reviewBlock(sessionId, args, pictures) {
    return reviewBlock(this, sessionId, args, pictures);
  }

  /**
   * What the person’s answer to a review writes beside it. @param {any} it @param {any} event @param {number} revision
   * @param {{ rest: import('./review-working.mjs').Rest, personId?: string | null, settles?: any }} by  who sent it, and the comments their page showed as addressed
   */
  personAnswer(it, event, revision, by) {
    return personAnswer(this, it, event, revision, by);
  }
}
