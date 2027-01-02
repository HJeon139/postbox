// The one owner of the lifecycle of a session’s review picture records (#2627; designs/architecture/review-pictures.md,
// “Who settles the record”). Turns, host turns, the store’s gate, a review’s revision, a restart and Delivery each raise
// a signal on the Bus, and only this listens, so no module outside the feature calls one of its steps. Each signal has
// this one listener, and the Bus runs it where its call ran, synchronously (designs/architecture/services.md, “Bus”).

import { picturesAbandoned, picturesRevised } from './review-picture-asks.mjs';
import { picturesBack, picturesForgotten, picturesReattached, picturesSent, supersededDropped } from './review-picture-record.mjs';
import { pendingDropped, picturesSettled } from './review-picture-settle.mjs';
import { gated as storeGated } from './store-outage.mjs';

export class PictureLifecycle {
  /**
   * @param {{ bus: any, store: any, sessions: any, delivery: any, threads: any, gated: (fn: () => void) => unknown }} deps
   *   gated: runs fn now while the store can be written, or once it can (store-outage.mjs, gated)
   */
  constructor({ bus, store, sessions, delivery, threads, gated }) {
    // What the feature’s steps read, under the names they take it by: the sessions as held writes leave them, the
    // records’ writes, the inboxes, and the conversations a review may be in.
    const rt = {
      store,
      sessions,
      delivery,
      threads,
      get s() {
        return store.state;
      },
    };
    // A turn that reached its agent, as it ends or is stopped, settles what it carried; one that never did gives it back.
    bus.on('turn.reached', ({ sessionId, turn, stopped }) => gated(() => picturesSettled(rt, sessionId, turn, { stopped })));
    bus.on('turn.unreached', ({ sessionId, turn }) => gated(() => picturesBack(rt, sessionId, turn)));
    bus.on('conversation.restarted', ({ sessionId, turn }) => gated(() => picturesForgotten(rt, sessionId, turn)));
    // A host turn’s files are ready, it’s attached again after a restart, or Postbox gave up attaching it.
    bus.on('remote.sent', ({ sessionId, turn }) => picturesSent(rt, sessionId, turn));
    bus.on('remote.reattached', ({ sessionId, from, to }) => picturesReattached(rt, sessionId, from, to));
    bus.on('remote.abandoned', ({ sessionId, turnId }) => picturesAbandoned(rt, sessionId, turnId));
    bus.on('review.revised', ({ itemId, revision }) => picturesRevised(rt, itemId, revision));
    bus.on('restart.interrupted', () => pendingDropped(rt));
    bus.on('inbox.settling', ({ sessionId }) => supersededDropped(delivery, sessionId));
  }
}

/**
 * The owner, from the runtime’s services and the store’s gate, as the composition root builds it: server/runtime.mjs is
 * at its ceiling, so it calls this (designs/architecture/services.md, “The composition root”). @param {any} rt
 */
export const pictureLifecycle = (rt) =>
  new PictureLifecycle({ bus: rt.bus, store: rt.store, sessions: rt.sessions, delivery: rt.delivery, threads: rt.threads, gated: (fn) => storeGated(rt, fn) });
