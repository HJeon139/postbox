// Each pass of the start over what’s stored is apart from the rest (#2094, server/startup-pass.mjs): a stored record
// in a shape a pass doesn’t expect is logged, and Postbox starts. Before, one such record threw out of start(), and
// Postbox didn’t start at all.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { allowServerLog, assertNoServerFailures, captureServerLog } from './server-log.mjs';
import { tempDir } from './temp-dirs.mjs';

process.env.POSTBOX_BACKENDS = 'mock';
const { start } = await import('../server/index.mjs');
captureServerLog();

const reply = { kind: 'agent', status: 'done', handle: 'linted', text: 'Done.' };
/** Stored records each of which stopped the start, and the passes that read it. */
const STORED = /** @type {const} */ ([
  ['a reply whose steps aren’t a list', ['settling the turns the restart cut off'], { ...reply, activity: { steps: {} } }],
  ['a reply with a step that is null', ['settling the turns the restart cut off'], { ...reply, activity: { steps: [null] } }],
  [
    'a streaming reply whose steps aren’t a list',
    ['settling the turns the restart cut off', 'ending the replies still streaming'],
    { ...reply, status: 'streaming', turnId: 'tu_1', text: '', activity: { steps: {} } },
  ],
]);

for (const [name, passes, item] of STORED) {
  test(`Postbox starts on a folder that holds ${name}, and logs each pass it stopped`, async () => {
    const dir = tempDir('pb-startup-pass-');
    const options = { port: 4466, dataDir: dir, demo: false, quiet: true, claudeHome: dir, listen: false };
    const first = await start({ ...options, fresh: true });
    first.store.emit('project', { id: 'p1', name: 'P', folder: dir });
    const t = first.rt.createThread({ projectId: 'p1', title: 'T', personaIds: [first.rt.createPersona({ handle: 'linted', backend: 'mock' }).id] });
    const se = arrange.agentIn(first.rt, t.id);
    first.store.emit('item.add', { threadId: t.id, item: { id: 'it_stored', at: 1, sessionId: se.id, ...item } });
    const sound = arrange.post(first.rt, t.id, { kind: 'user', text: 'Still here.' });
    await first.close();

    for (const what of passes) allowServerLog(new RegExp(`Postbox started, but stopped partway through ${what}`));
    const again = await start(options);
    try {
      assert.equal(again.store.item(t.id, sound.id)?.text, 'Still here.', 'it starts, with every conversation');
      assertNoServerFailures();
    } finally {
      await again.close();
    }
  });
}
