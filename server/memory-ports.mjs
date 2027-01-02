// Memory as the runtime builds it: from the runtime’s services, with its ports bound to the code behind them. Memory’s own
// modules take Memory, never the runtime (memory-service.mjs), so this is the one place that joins the two. server/runtime.mjs
// is at its ceiling, so it calls this (designs/architecture/services.md, “The composition root”).

import { Memory } from './memory-service.mjs';
import { gotOf } from './review-picture-had.mjs';
import { heldFor } from './wake-cards.mjs';

/** What an agent reads of its conversation (designs/architecture/services.md, “Memory”). @param {any} rt */
export function memoryFor(rt) {
  const memory = new Memory({
    store: rt.store,
    threads: rt.threads,
    sessions: rt.sessions,
    personas: rt.personas,
    placement: rt.placement,
    assets: rt.assets,
    apps: rt.apps,
    // The messages held for an agent on a card waiting for the person come into its catch-up (#693).
    catchUpLines: (se) => heldFor(rt, se),
    picturesGot: (se, it) => gotOf(rt, se, it),
  });
  // The readers of an item brought forward read on from its stub, before the call returns (#1041).
  rt.bus.on('item.moved', ({ threadId, id, stubId }) => memory.moveMarkers(threadId, id, stubId));
  return memory;
}
