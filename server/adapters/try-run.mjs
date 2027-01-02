// One short turn of a harness with a model, for the Model field’s “Try it” (#1977; designs/backends.md, “Try it”): what
// every backend’s try shares. Each reads the stream with the mapper its turns are read with, so “answered” and “failed”
// mean here what they mean for a turn. A try resolves when the model answered, and rejects with why when it didn’t.

import { createInterface } from 'node:readline';
import { codeOf, failedWith } from '../error-words.mjs';
import { stopOnAbort, stopTurn } from './process-group.mjs';
import { stderrTail } from './stderr-tail.mjs';

/**
 * Why a CLI didn’t start, in Postbox’s words and its code: Node’s own text names the CLI’s place on this computer (#732).
 * @param {string} name  the harness’s @param {unknown} e  the spawn’s error
 */
export function startFailed(name, e) {
  if (codeOf(e) === 'ENOENT') return `${name} isn’t installed, or isn’t on the PATH. Install it, then try again.`;
  return failedWith(`${name} couldn’t start`, e, 'Check that it’s installed and that you can run it.');
}

/** What a try asks. */
export const TRY_PROMPT = 'Reply with the word OK.';
/** The persona a try’s CLI runs as: the model, at low effort, since the answer’s quality isn’t what’s asked. @param {string} model */
export const tryPersona = (model, effort = 'low') => ({ handle: 'try', model, effort });

/** The most of an answer an ask keeps (child-advisor.mjs): a try keeps only enough to see that the model said something. */
export const ASK_MAX = 40_000;

/** How long an agent’s ask_advisor call waits for the answer (child-advisor.mjs): a harness’s own limit on a tool call must be longer. */
export const ADVISOR_MS = 3 * 60_000;

/**
 * What a try runs as and asks, and the context its words go to. An ask (on.ask) is the same one turn with its own prompt
 * and effort, whose whole answer is kept: the advisor’s (child-advisor.mjs). @param {string} model @param {TryOn} on
 */
export function tryOf(model, on) {
  const persona = tryPersona(model, on.ask?.effort);
  return { persona, ctx: tryContext(persona, on.signal, on.ask ? ASK_MAX : 200), prompt: on.ask?.prompt ?? TRY_PROMPT };
}

/**
 * Where a try runs. cwd: an empty folder of Postbox’s own, here or on the host. spawnOnHost: for a host, the spawn that
 * runs it there (server/remote/process.mjs), given what its start carries besides (a Kiro agent file).
 * ask: a prompt of its own in place of the try’s, with its effort, whose whole answer is kept (tryOf).
 * @typedef {{ cwd: string, signal: AbortSignal, spawnOnHost?: (also?: { agentFile?: { name: string, text: string } }) => any, ask?: { prompt: string, effort?: string } }} TryOn
 */

/**
 * Marks an error as one that says nothing of the model: the CLI didn’t start, its host went away, it was stopped, or
 * Claude Code isn’t signed in. @template {Error} E @param {E} error @returns {E} */
export const notItsModel = (error) => Object.assign(error, { notItsModel: true });

/**
 * The turn context a mapper writes to: nothing is shown or kept, but whether the model said anything.
 * @param {ReturnType<typeof tryPersona>} persona @param {AbortSignal} signal @param {number} [max]  the most of what it said that’s kept
 */
export function tryContext(persona, signal, max = 200) {
  const ctx = {
    persona,
    signal,
    state: {},
    said: '',
    text: (/** @type {string} */ t) => {
      ctx.said = (ctx.said + t).slice(0, max);
    },
    status() {},
    activity() {},
    compaction() {},
    saveState() {},
  };
  return ctx;
}

/**
 * Runs the CLI until it ends, or until `read` says its answer is in, which then stops it. Settles once its whole
 * process group has exited, as a turn does (#126).
 * @param {{ name: string, spawnImpl: any, bin: string, args: string[], env?: NodeJS.ProcessEnv, kill?: any, list?: any }} cli
 *   name: the backend’s, for a CLI that doesn’t start
 * @param {TryOn} on @param {ReturnType<typeof tryContext>} ctx
 * @param {{ input?: string | null, begin?: (send: (message: any) => void) => void, read: (event: any, send: (message: any) => void) => ({ error: Error | null } | void),
 *   end: (code: number | null, stderr: string, signal?: string | null) => Error | null }} io
 *   input: what goes on stdin, which then ends; null for a CLI that takes none; left out, stdin stays open for `send`,
 *   one JSON line each. read: each JSON line; an answer ends the try. end: how the CLI’s own end reads
 * @returns {Promise<void>}
 */
export function runTry({ name, spawnImpl, bin, args, env = process.env, kill, list }, { cwd, signal }, ctx, { input, begin, read, end }) {
  return new Promise((resolve, reject) => {
    const settle = (/** @type {Error | null} */ error) => {
      if (!error) return resolve();
      // Words said before it failed: the model runs, whatever went wrong after.
      reject(ctx.said.trim() ? notItsModel(error) : error);
    };
    const unstarted = (/** @type {Error} */ e) => settle(notItsModel(new Error(startFailed(name, e))));
    /** @type {any} */
    let child;
    try {
      // Its own process group, so a stop reaches everything it started (#126).
      child = spawnImpl(bin, args, { cwd, env, stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'], detached: true });
    } catch (e) {
      return unstarted(/** @type {Error} */ (e));
    }
    const exited = new Promise((r) => {
      for (const event of ['exit', 'close', 'error']) child.once(event, r);
    });
    const stop = stopOnAbort(signal, () => stopTurn(child, { exited, kill, list }));
    child.on('error', unstarted);
    const stderr = stderrTail(child);
    const send = (/** @type {any} */ message) => void child.stdin.write(`${JSON.stringify(message)}\n`);
    /** @type {{ error: Error | null } | null} what the stream said, once its answer is in */
    let answer = null;
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (answer) return;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return; // not every line has to be JSON
      }
      answer = read(event, send) ?? null;
      if (answer) stop.now();
    });
    child.on('close', (/** @type {number | null} */ code) =>
      stop.settle(() => {
        stop.off();
        if (answer) return settle(answer.error);
        if (signal.aborted) return settle(notItsModel(new Error(`${name} was stopped.`)));
        if (child.interrupted) return settle(notItsModel(new Error(`${name}’s process on the host ended without finishing.`)));
        settle(end(code, stderr(), child.signalCode));
      }),
    );
    child.stdin?.on('error', () => {}); // A CLI that exited first closes its input; its close answers.
    if (typeof input === 'string') child.stdin.end(input);
    begin?.(send);
  });
}
