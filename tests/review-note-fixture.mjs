// #2824. The adapter and Git are fake. The turn, ledger, inbox and restart are real.
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Ledger } from '../server/ledger.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { ScriptedAdapter, settle } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';
import { fakeGit, memIo } from './work-replay.mjs';

export const SHA = 'abcdef1'.padEnd(40, '2');
/** The small model's answer, by name: an unchecked fix after review handed over, unless `o` says otherwise. @param {Record<string, boolean>} [o] */
export const verdict = (o = {}) =>
  JSON.stringify({ handsOver: true, moreToCome: false, stepsLater: false, personWaived: false, otherChecked: false, fixAfterReview: true, ...o });
export const FIX = verdict();

/** What `git show` says of SHA: a one-line change, for a room whose commit size is known. */
export const ONE_LINE = [[/show .*abcdef1/, { stdout: `${'abcdef1'.padEnd(40, '2')}\x1frepaired\n\n1\t1\tREADME.md\n` }]];
/** What `git show` says of another commit: `added` lines added to one file. @param {string} sha @param {number} added */
export const counted = (sha, added) => [new RegExp(`show .*${sha}`), { stdout: `${sha}\x1fwork\n\n${added}\t0\tREADME.md\n` }];

export function room({ store = new Store(null), alone = false, backend = 'kiro-cli', answer = async () => FIX, git = [] } = {}) {
  const adapter = new ScriptedAdapter();
  adapter.name = backend;
  adapter.tryModel = async () => '';
  const adapters = new AdapterRegistry().register(adapter);
  const asks = [];
  adapters.models = {
    last: () => [],
    list: async () => ({ models: [backend === 'antigravity-cli' ? 'gemini-4-hydrogen-low' : 'claude-haiku-4-5'] }),
    tries: {
      async ask(backend, host, model, request) {
        asks.push({ backend, host, model, ...request });
        return { text: await answer() };
      },
    },
  };
  const ledger = new Ledger({ store, io: memIo(), git: fakeGit(git), now: Date.now });
  const rt = new Runtime({ store, adapters, ledger, config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 } });
  adapter.rt = rt;
  let t = Object.values(store.state.threads)[0];
  if (!t) {
    store.emit('project', { id: 'p1', name: 'P', folder: tempDir('review-note-') });
    const agents = alone ? ['alpha'] : ['alpha', 'beta'];
    t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: agents.map((handle) => rt.createPersona({ handle, backend }).id) });
  }
  const [alpha, beta] = arrange.sessionsIn(rt, t.id);
  const send = (text = '@alpha Finish the change.') => rt.sendMessage(t.id, { text });
  const finish = async (step = ready, text) => {
    adapter.next.push(step);
    send(text);
    await settle(rt);
    await ledger.idle();
    await settle(rt);
  };
  return { adapter, asks, rt, t, alpha, beta, send, finish, store };
}

export function commit(c, sha = SHA) {
  c.toolUse({ id: sha, name: 'Bash', input: { command: 'git commit -m repaired' } });
  c.toolResult({ id: sha, text: '[topic abcdef1] repaired', result: { gitOperation: { commit: { sha, branch: 'topic' } } } });
}

export async function ready(c) {
  commit(c);
  c.text('The last review finding took one line. It can ship.');
}
