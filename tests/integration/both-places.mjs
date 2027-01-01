// A Postbox with one agent, on this computer or on a host (#2897), so a case written once runs in both places
// (both-places.test.mjs). The host is the one tools/host-here.mjs makes for a live room: Postbox’s real install,
// connection, daemon, runner and shim, with only `ssh` replaced. In both, `claude` is the same stand-in, and the agent
// is reached only through what a page or an agent can do.

import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { start } from '../../server/index.mjs';
import { HOST_HERE, makeHostHere } from '../../tools/host-here.mjs';
import * as arrange from '../arrange.mjs';
import { freePort } from '../process/chrome.mjs';
import { hostSocketBase } from '../socket-base.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { FIXTURES, NO_UNIX, until } from './host.mjs';
import { wholeLines } from './remote-pipeline-machines.mjs';

/** Where an agent runs: on Postbox’s own computer, or on a host. */
export const PLACES = /** @type {const} */ (['this computer', 'a host']);
const STANDIN = join(FIXTURES, 'claude-standin.mjs');
/** What the test changes in its own environment, put back when a place’s tests end. */
const CHANGED = ['PATH', 'POSTBOX_CLAUDE_BIN', 'POSTBOX_BACKENDS'];

/** The stand-in’s runs so far, oldest first, each by what it wrote down. @param {string} trace */
const runs = (trace) =>
  readdirSync(trace)
    .filter((f) => /^\d+\.jsonl$/.test(f))
    .map((f) => wholeLines(readFileSync(join(trace, f), 'utf8')))
    .filter((events) => events.length)
    .sort((a, b) => a[0].at - b[0].at)
    .map((events) => ({ start: events[0], has: (/** @type {string} */ ev) => events.find((e) => e.ev === ev) }));

/**
 * Starts a Postbox whose agent @coder runs at `place`, asking before it acts.
 * @param {typeof PLACES[number]} place
 */
async function open(place) {
  const root = tempDir('pbw-', hostSocketBase('pbw-', '/o/h'));
  const [trace, claude, folder] = [join(root, 'trace'), join(root, 'claude'), join(root, 'o', 'h', 'project')];
  for (const dir of [trace, folder]) mkdirSync(dir, { recursive: true });
  writeFileSync(claude, `#!/bin/sh\nPOSTBOX_STANDIN_TRACE='${trace}' exec '${process.execPath}' '${STANDIN}' "$@"\n`, { mode: 0o755 });
  const host = makeHostHere(join(root, 'o'), { path: '/usr/bin:/bin:/usr/sbin:/sbin', realHome: root, programs: { claude } });
  const was = Object.fromEntries(CHANGED.map((k) => [k, process.env[k]]));
  process.env.PATH = `${host.bin}${delimiter}${process.env.PATH}`;
  process.env.POSTBOX_CLAUDE_BIN = claude;
  const none = async () => null;
  const app = await start({
    port: await freePort(),
    dataDir: join(root, 'data'),
    fresh: true,
    quiet: true,
    claudeHome: root,
    probes: { kiro: none, agy: none, codex: none },
  });
  const close = async () => {
    for (const k of CHANGED) {
      if (was[k] === undefined) delete process.env[k];
      else process.env[k] = was[k];
    }
    await app.close();
  };
  try {
    return { place, rt: app.rt, store: app.store, trace, folder, ...(await agentAt(place, app, folder, host.node)), close };
  } catch (e) {
    await close(); // or the process never ends
    throw e;
  }
}

/**
 * Makes @coder at `place`, and its project, whose folder is the same one in both. leave: removes Postbox from the host.
 * @param {typeof PLACES[number]} place @param {Awaited<ReturnType<typeof start>>} app @param {string} folder @param {string} nodePath
 */
async function agentAt(place, { rt, store }, folder, nodePath) {
  store.emit('project', { id: 'p1', name: 'P', folder });
  let remote;
  if (place === 'a host') {
    const h = rt.addHost({ name: HOST_HERE, settings: { nodePath } });
    assert.equal((await rt.installHost(h.id)).ok, true);
    rt.setProjectHostFolder('p1', h.id, folder);
    remote = { hostId: h.id };
  }
  const coder = rt.createPersona({ handle: 'coder', backend: 'claude-code', ...(remote ? { remote } : {}) });
  store.emit('persona', { ...rt.persona(coder.id), permissionMode: 'ask' });
  return { coder, leave: async () => void (remote && (await rt.removeHost(remote.hostId))) };
}

/** A conversation of its own with @coder, in an open Postbox. @param {Awaited<ReturnType<typeof open>>} p */
function conversation({ place, rt, store, trace, folder, coder }) {
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [coder.id] });
  const se = () => arrange.sessionsIn(rt, t.id)[0];
  const items = () => store.items(t.id);
  const rest = () => until(() => !arrange.running(rt, se().id) && !arrange.exiting(rt, se().id), 'the agent’s turn to end', 20_000);
  /** Sends a message, and returns what finds the process it starts. @param {string} text @param {object[]} [attachments] */
  const say = async (text, attachments = []) => {
    const n = runs(trace).length;
    rt.sendMessage(t.id, { text, attachments });
    return () => runs(trace)[n];
  };
  return {
    place,
    rt,
    store,
    t,
    se,
    items,
    folder,
    rest,
    /** What the agent’s next process was told, once its turn has ended. @param {string} text @param {object[]} [attachments] */
    async told(text, attachments) {
      const run = await say(text, attachments);
      const { start } = await until(run, 'the agent’s process to start', 30_000);
      await rest();
      return start;
    },
    /** Sends a message whose turn makes these tool calls; while: what the person does meanwhile. Returns their answers. */
    async call(/** @type {{ name: string, args: object }[]} */ calls, /** @type {() => Promise<unknown>} */ meanwhile = async () => {}) {
      writeFileSync(join(trace, 'calls.json'), JSON.stringify(calls));
      const run = await say('Do the next part. standin:calls');
      await meanwhile();
      const { answers } = await until(() => run()?.has('called'), 'the agent’s calls', 30_000);
      await rest();
      return /** @type {{ name: string, text: string, isError: boolean }[]} */ (answers);
    },
    /**
     * A turn of one of the stand-in’s recorded scenarios (claude-standin.mjs), to its end.
     * @param {string} scenario @param {(run: () => ReturnType<typeof runs>[number] | undefined) => Promise<unknown>} meanwhile
     */
    async played(scenario, meanwhile) {
      const run = await say(`Do it. standin:${scenario}`);
      await meanwhile(run);
      await rest();
      return /** @type {ReturnType<typeof runs>[number]} */ (run());
    },
    /** The permission card that waits for the person. */
    card: () => items().find((i) => i.kind === 'permission' && i.status === 'open'),
    block: (/** @type {string} */ id) => items().find((i) => i.kind === 'block' && i.block?.id === id),
  };
}

/** Runs the cases in both places, each in a conversation of its own in one Postbox a place. @param {Record<string, (c: ReturnType<typeof conversation>) => Promise<void>>} cases */
export function inBothPlaces(cases) {
  for (const place of PLACES)
    test(`#2897 an agent on ${place}`, { skip: NO_UNIX, timeout: 180_000 }, async (t) => {
      const p = await open(place);
      t.after(() => p.leave().finally(p.close));
      for (const [name, run] of Object.entries(cases)) await t.test(name, { timeout: 60_000 }, () => run(conversation(p)));
    });
}
