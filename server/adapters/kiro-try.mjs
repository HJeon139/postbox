// Trying a model on the Kiro CLI (#1977, try-run.mjs): one turn of a custom agent with no tools and no MCP servers,
// written for the try and removed after it, as a turn’s is (kiro-agent-files.mjs), and on a host by its daemon.

import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { SYSTEM } from '../claude-once.mjs';
import { removeKiroAgent, writeKiroAgent } from './kiro-agent-files.mjs';
import { createKiroMapper, kiroArgs } from './kiro-cli.mjs';
import { kiroError, kiroExitError } from './kiro-errors.mjs';
import { kiroHomeFor } from './kiro-home.mjs';
import { runTry, TRY_PROMPT, tryContext, tryPersona } from './try-run.mjs';

/** The agent file’s text. @param {string} name */
const agentText = (name) =>
  JSON.stringify({ name, description: 'Postbox tries a model', prompt: SYSTEM, tools: [], includeMcpJson: false, mcpServers: {} }, null, 2);

/**
 * @param {{ bin: string, spawn: any, kill: any, list: any, env: NodeJS.ProcessEnv, isolatedHome: string, workRoot: string }} adapter
 * @param {string} model @param {import('./try-run.mjs').TryOn} on
 */
export async function tryKiro({ bin, spawn, kill, list, env, isolatedHome, workRoot }, model, on) {
  const persona = tryPersona(model);
  const ctx = tryContext(persona, on.signal);
  const agent = `postbox-${persona.handle}-${randomUUID().slice(0, 8)}`;
  const text = agentText(agent);
  const file = on.spawnOnHost ? null : join(kiroHomeFor(persona, { isolatedHome, env }), 'agents', `${agent}.json`);
  if (file) await writeKiroAgent(file, text, workRoot);
  const mapper = createKiroMapper(ctx);
  const spawnImpl = on.spawnOnHost?.({ agentFile: { name: `${agent}.json`, text } }) ?? spawn;
  try {
    await runTry({ name: 'The Kiro CLI', spawnImpl, bin, args: kiroArgs({ persona, agent, prompt: TRY_PROMPT, stdin: true }), env, kill, list }, on, ctx, {
      input: TRY_PROMPT,
      read: (e) => mapper.push(e),
      end(code, stderr) {
        if (mapper.error) return kiroError(mapper.error, mapper.error);
        if (code === 0 && (mapper.finished || mapper.endTurn())) return null;
        const message = kiroExitError(code, stderr);
        return kiroError(message, `${message} ${stderr}`);
      },
    });
  } finally {
    if (file) await removeKiroAgent(file, workRoot);
  }
}
