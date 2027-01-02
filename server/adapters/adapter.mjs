// The adapter interface: the one place a model connects to Postbox. Throw (or reject) to fail the turn, which shows it
// with Retry. Its messages, turn context and capabilities: designs/architecture/adapters.md, “The adapter interface”.

/**
 * @typedef {{ stdin: 'file' | 'none' | 'held', env: string[], server: 'mcp-config' | 'agent-file' | 'codex-config' | 'plugin',
 *   work: 'events' | 'open-tool-call' | 'model-checks', backgroundTasks?: string, signInError: Record<string, unknown> | null }} RemoteCapabilities
 */

// capabilities.scriptsTools (#2986): it calls tools from scripts that print an answer whole, so a tool’s picture goes as a file.
// capabilities.promptImages (#2581): 'parts', it takes the person’s pictures and a review’s as image parts of the turn’s message (a host
// turn’s stdin file); 'paths', as files it opens with the message (a host turn’s folder); with neither, the message
// names their files to open (server/adapters/turn-pictures.mjs).
/**
 * @typedef {{ name: string, capabilities?: { fork?: boolean, permissions?: 'rules' | 'none', resume?: boolean, tools?: 'deny-list' | 'none', isolation?: boolean, promptTool?: boolean, promptHook?: boolean, promptImages?: 'parts' | 'paths', models?: string[],
 *   remote?: RemoteCapabilities },
 *   deliver(session: object, message: object, ctx: object): Promise<void>, dispose?(session: object): void,
 *   promptCard?(call: any, args: any): { tool: string, input: any } | null,
 *   refuses?(line: string, state: object, handle: string): string | null }} Adapter
 *   refuses: why a command (`/name args`) can’t run now, asked before it’s posted (agent-commands.mjs); a reason
 *   refuses it with a 422, as Codex refuses /compact with no conversation (#425).
 */

/**
 * A turn’s remote context (#120), as the runtime passes it in ctx.remote.
 * @typedef {{ link: any, welcome: any, settings: Record<string, any>, folder: string, version: string,
 *   turn?: string, nextTurn: () => Promise<string>, attach?: { turn: string }, resumeInterrupted?: boolean, bring?: boolean,
 *   asksByPrompt?: boolean, attachments?: import('../remote/attachments.mjs').RemoteAttachment[], allow?: string[], resent?: boolean,
 *   takeBack?: (holds: (state: any) => boolean, waitMs: number) => Promise<{ taken: true } | { taken: false, why: string }>,
 *   heldBy?: (holds: (state: any) => boolean) => string }} RemoteContext
 *   asksByPrompt: false for a backend that doesn’t ask through permission_prompt (server/permission-prompt.mjs)
 *   takeBack: a thread the harness says another process still writes, taken back from this agent’s own earlier turn
 *   there that Postbox is stopping, or why not (server/remote/turns-take-back.mjs, #2081). heldBy: which turn holds it,
 *   when Codex refuses it again after it was taken back
 */

/**
 * The host’s shim’s arguments for host turn `turn`: its path, the turn, --bring when the runtime says the turn may
 * post to the conversation (ctx.remote.bring: any turn in a side or topic thread, #382), so the shim lists
 * bring_to_conversation as the laptop’s server would, and --no-prompt for a backend that doesn’t ask through
 * permission_prompt, which the shim then doesn’t list either (server/remote/host/shim.mjs).
 * @param {RemoteContext} remote @param {string} shim @param {string} turn
 */
export const shimArgs = (remote, shim, turn) => [shim, turn, ...(remote.bring ? ['--bring'] : []), ...(remote.asksByPrompt === false ? ['--no-prompt'] : [])];

/**
 * Refuses a remote context the runtime didn’t fill in, before anything starts on the host: the turn ID it owns (an
 * attach brings its own) and Postbox’s version, which names the shim’s folder there.
 * @param {RemoteContext} remote @param {{ attach?: boolean }} [o]
 */
export function checkRemoteContext(remote, { attach = false } = {}) {
  if (!attach && (typeof remote.turn !== 'string' || !remote.turn))
    throw new Error('A remote turn needs its turn ID from the runtime (ctx.remote.turn), so it wasn’t started on the host.');
  if (typeof remote.version !== 'string' || !remote.version)
    throw new Error('A remote turn needs Postbox’s version (ctx.remote.version) to find the shim on the host, so it wasn’t started.');
  if (!attach && typeof remote.nextTurn !== 'function')
    throw new Error('A remote turn needs ctx.remote.nextTurn from the runtime, so it wasn’t started on the host.');
}

/**
 * The adapter registered for a backend, or null when none is, or none is named: what a check of its capabilities
 * reads, so it asks what the adapter can do, never its name.
 * @param {{ adapters: { names(): string[], get(name: string): any } }} rt @param {unknown} backend
 */
export function adapterOf(rt, backend) {
  return typeof backend === 'string' && backend && rt.adapters.names().includes(backend) ? rt.adapters.get(backend) : null;
}

export class AdapterRegistry {
  /** What each harness lists as its models, here and on hosts, once Postbox starts. @type {import('../model-lists.mjs').ModelLists | null} */
  models = null;

  constructor() {
    this.adapters = new Map();
    /** The backends registered to run only on a host: their CLI isn’t on this computer (#120). */
    this.hostOnly = new Set();
  }
  /**
   * An adapter runs on this computer unless it’s registered with here: false. server/index.mjs registers Claude Code,
   * Kiro CLI, Codex and Antigravity that way when their CLI isn’t found, so an agent can still run them on a host; anything else
   * (the mock, or a scripted adapter a check or test puts in) runs here. Registering a name again replaces its adapter
   * and where it runs.
   * @param {any} adapter @param {{ here?: boolean }} [o]
   */
  register(adapter, { here = true } = {}) {
    this.adapters.set(adapter.name, adapter);
    if (here) this.hostOnly.delete(adapter.name);
    else this.hostOnly.add(adapter.name);
    return this;
  }
  /** Whether a registered backend runs on this computer. @param {string} name */
  runsHere(name) {
    return this.adapters.has(name) && !this.hostOnly.has(name);
  }
  get(name) {
    const a = this.adapters.get(name);
    if (!a) throw new Error(`No adapter is registered for “${name}”. See README, “Run real agents”.`);
    return a;
  }
  names() {
    return [...this.adapters.keys()];
  }
}
