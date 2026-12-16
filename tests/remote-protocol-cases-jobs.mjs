// The protocol tests’ cases for a turn’s background jobs on a host (#1614): `stop`, which may keep them, the question and
// the answer about the ones kept, and the stop of one. tests/remote-protocol.test.mjs merges them with the rest.

export const JOB_CASES = {
  'postbox-to-daemon': {
    stop: {
      ok: { turn: 't1', keep: [{ id: 'bw7otx144', command: 'npm test' }], at: 5120 },
      bad: [
        [{}, /stop needs “turn”/],
        [{ turn: 't1', keep: [{ id: 'b1', command: 'a' }] }, /stop needs “at”/],
        [{ turn: 't1', at: 5 }, /“at” isn’t a field of stop/],
        [{ turn: 't1', keep: [{ id: 'b1' }], at: 5 }, /stop\.keep\[0\] needs “command”/],
        [
          {
            turn: 't1',
            keep: [
              { id: 'b1', command: 'a' },
              { id: 'b1', command: 'b' },
            ],
            at: 5,
          },
          /names the job “b1” twice/,
        ],
      ],
    },
    jobs: { ok: { turn: 't1' }, bad: [[{}, /jobs needs “turn”/]] },
    'job-stop': { ok: { turn: 't1', job: 'b1' }, bad: [[{ turn: 't1' }, /job-stop needs “job”/]] },
  },
  'daemon-to-postbox': {
    jobs: {
      ok: {
        turn: 't1',
        jobs: [
          { id: 'b1', state: 'running' },
          { id: 'b2', state: 'ended' },
        ],
      },
      bad: [[{ turn: 't1', jobs: [{ id: 'b1', state: 'stopped' }] }, /jobs\.jobs\[0\]\.state must be one of/]],
    },
  },
};
