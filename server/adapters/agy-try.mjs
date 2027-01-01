// Trying a model on the Antigravity CLI (#1977, try-run.mjs): one headless turn without Postbox’s plugin, in agy’s
// default mode, where it refuses any call it would ask about.

import { withQuota } from '../harness-failure.mjs';
import { agyArgs } from './agy-args.mjs';
import { exitError, quotaIn } from './agy-errors.mjs';
import { stdinLine } from './agy-remote.mjs';
import { agyEffort, agyModel, createAgyMapper } from './antigravity-cli.mjs';
import { runTry, tryOf } from './try-run.mjs';

/**
 * @param {{ bin: string, spawn: any, kill: any, list: any, env: NodeJS.ProcessEnv, capabilities: any }} adapter
 * @param {string} model @param {import('./try-run.mjs').TryOn} on
 */
export function tryAgy({ bin, spawn, kill, list, env, capabilities }, model, on) {
  const { persona, ctx, prompt } = tryOf(model, on);
  const runs = agyModel(persona, capabilities.models);
  const args = agyArgs({ persona, model: runs, effort: agyEffort(runs, persona.effort), prompt, stdin: Boolean(on.spawnOnHost) });
  const mapper = createAgyMapper(ctx);
  return runTry({ name: 'Antigravity', spawnImpl: on.spawnOnHost?.() ?? spawn, bin, args, env, kill, list }, on, ctx, {
    input: on.spawnOnHost ? stdinLine(prompt) : null,
    read: (e) => mapper.push(e),
    end(code, stderr, signal) {
      if (mapper.error) return withQuota(new Error(mapper.error), mapper.quota ?? quotaIn(stderr, Date.now()));
      return code === 0 && mapper.finished ? null : new Error(exitError(code, stderr, signal));
    },
  }).then(() => ctx.said);
}
