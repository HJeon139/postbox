// A `remove` refused over kept jobs it can’t tell (server/remote/host/daemon-remove.mjs, #1606) leaves the host as it
// was, the streams of its turns included: the laptop keeps the host, so whoever reads a turn still hears it.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { appendFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { TURN_FILES } from '../shared/remote-protocol.mjs';
import { GROUPS } from './remote-daemon-jobs-rig.mjs';
import { hello, setup, startMsg, waitFor } from './remote-daemon-setup.mjs';

test('a remove refused over kept jobs it can’t tell leaves a turn’s stream flowing', async () => {
  const s = setup();
  try {
    mkdirSync(s.p.jobs, { recursive: true });
    writeFileSync(s.p.turnJobs('t0'), JSON.stringify({ bootId: s.state.boot, jobs: GROUPS }));
    const c = await hello(s);
    c.send('start', startMsg('t2'));
    await c.msgs.next('started');
    const out = s.p.turn('t2', TURN_FILES.out);
    await writeFile(out, '{"n":1}\n');
    c.send('read', { turn: 't2', from: 0 });
    assert.equal((await c.msgs.next('line')).text, '{"n":1}');
    s.state.goneGroups = null;
    c.send('remove');
    // Its runner’s process goes at Stop, as remove’s wait sees it, while the runner still answers its follower: so the
    // follower is there when the jobs are found untold.
    await waitFor(() => s.kills.some(([, sig]) => sig === 'SIGINT'));
    s.state.same = false;
    assert.match((await c.msgs.next('error')).message, /can’t be listed.*turn t0 .*nothing was removed/);
    await appendFile(out, '{"n":2}\n');
    assert.deepEqual(await c.msgs.next('line'), { type: 'line', turn: 't2', offset: 8, next: 16, text: '{"n":2}' });
  } finally {
    await s.done();
  }
});
