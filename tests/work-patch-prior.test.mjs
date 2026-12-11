// #2112: a work.patch builds the entry’s pre-patch fields (`prior`) only while an event stream is open, since only a
// stream’s frame carries them (server/store-reject.mjs, workPatchPrior). With no page open, a write costs what it did.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';

// Found in the integrator’s review of #2127: a store with no page open must not build `prior` and throw it away, a cost
// per write that no frame carries. Counted by the conversation’s Work reads, a patch with no stream open reads it less
// than one with a stream open, which builds `prior` from it.
test('#2112: with no stream open, a work.patch builds no prior: it reads the Work less than with one open', () => {
  /** Reads of conversation c’s Work for one patch, with `streams` open. @param {number} streams */
  const readsFor = (streams) => {
    const store = new Store(null);
    store.emit('project', { id: 'p', name: 'P' });
    store.emit('thread', { id: 'c', projectId: 'p', title: 'T' });
    store.emit('work.add', { convId: 'c', entry: { id: 'wc_1', kind: 'command', turnId: 'tu_1', handle: 'dev', state: 'running', command: 'ls' } });
    store.liveStreams = streams;
    let reads = 0;
    store.state.work = new Proxy(store.state.work, {
      get(target, prop, receiver) {
        if (prop === 'c') reads++;
        return Reflect.get(target, prop, receiver);
      },
    });
    store.emit('work.patch', { convId: 'c', id: 'wc_1', patch: { exit: 0 } });
    return reads;
  };
  const open = readsFor(1);
  const none = readsFor(0);
  assert.ok(none < open, `reads with no stream open (${none}) are fewer than with one open (${open})`);
});
