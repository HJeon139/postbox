// Trying a model on Codex (#1977, try-run.mjs): its app-server for one turn of a thread Codex doesn’t keep (`ephemeral`),
// in its read-only sandbox, never asking. Each request waits for the answer to the one before it.

import { cleanSaid } from '../../shared/text-parts.mjs';
import { SYSTEM } from '../claude-once.mjs';
import { codexModelOf } from './codex.mjs';
import { codexEffortOf, codexError, createCodexMapper, errorText } from './codex-mapper.mjs';
import { CODEX_MEMORY_OFF } from './codex-memory.mjs';
import { codexWebSearchArgs } from './codex-network.mjs';
import { SAID_MAX } from './codex-thread.mjs';
import { exitHow } from './exit-how.mjs';
import { runTry, tryOf } from './try-run.mjs';

/**
 * What an advisor’s run turns off (child-advisor.mjs): its prompt is an agent’s, which may carry text injected from a page
 * or a file, and Codex’s read-only sandbox still lets its shell read the whole disk, so it gets no shell, browser, apps or
 * pictures to read with. `-c`, not `--disable`: Codex refuses a feature it doesn’t know by that flag, and a later Codex
 * may drop one of these names; an override it doesn’t know is ignored, and a feature it dropped exposes no tool.
 */
export const ADVISOR_OFF = ['shell_tool', 'unified_exec', 'browser_use', 'browser_use_external', 'apps', 'view_image'].flatMap((f) => [
  '-c',
  `features.${f}=false`,
]);

/** @param {{ bin: string, spawn: any, kill: any, list: any }} adapter @param {string} model @param {import('./try-run.mjs').TryOn} on */
export function tryCodex({ bin, spawn, kill, list }, model, on) {
  const { persona, ctx, prompt } = tryOf(model, on);
  const mapper = createCodexMapper(ctx);
  const named = codexModelOf(persona);
  const withModel = named ? { model: named } : {};
  const cwd = on.cwd;
  const said = (/** @type {unknown} */ text) => cleanSaid(String(text), SAID_MAX);
  /** @type {string | null} what Codex last said went wrong, which the turn’s own end may leave out */
  let reported = null;
  const next = /** @type {Record<number, (result: any, send: (m: any) => void) => void>} */ ({
    1: (_result, send) => {
      send({ method: 'initialized', params: {} });
      const thread = { cwd, ...withModel, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', developerInstructions: SYSTEM };
      send({ id: 2, method: 'thread/start', params: thread });
    },
    2: (result, send) => {
      const input = [{ type: 'text', text: prompt }];
      send({ id: 3, method: 'turn/start', params: { threadId: result?.thread?.id, input, ...withModel, effort: codexEffortOf(persona), cwd } });
    },
  });
  const args = ['app-server', '--listen', 'stdio://', ...CODEX_MEMORY_OFF, ...codexWebSearchArgs(persona), ...(on.ask ? ADVISOR_OFF : [])];
  return runTry({ name: 'Codex', spawnImpl: on.spawnOnHost?.() ?? spawn, bin, args, kill, list }, on, ctx, {
    begin: (send) => send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'postbox', title: 'Postbox', version: '0.2.0' } } }),
    read(msg, send) {
      if (msg.id != null && msg.method) return send({ id: msg.id, error: { code: -32601, message: 'Postbox answers nothing while it tries a model.' } });
      if (msg.id != null) {
        if (msg.error) return { error: new Error(said(errorText(msg))) };
        return next[msg.id]?.(msg.result, send);
      }
      const result = mapper.push(msg);
      if (result?.error) reported = result.error;
      if (!result?.completed) return;
      if (result.status === 'completed') return { error: null };
      const why = reported ?? result.reason;
      return { error: codexError(`Codex turn ${result.status ?? 'did not complete'}${why ? `: ${said(why)}` : '.'}`, result) };
    },
    end: (code, stderr, signal) =>
      new Error(`Codex app-server ${exitHow(code, signal)} before the turn completed${stderr.trim() ? `: ${said(stderr.trim())}` : '.'}`),
  }).then(() => ctx.said);
}
