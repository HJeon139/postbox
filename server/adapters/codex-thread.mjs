import { cleanSaid } from '../../shared/text-parts.mjs';
import { agentSkills } from './agent-plugin.mjs';
import { deliverCodexGuide } from './codex-guide.mjs';
import { resumeTakingBack } from './codex-writer.mjs';
import { POSTBOX_SERVER } from './setup.mjs';
import { POSTBOX_SKILLS, postboxSkillsOn } from './skill-config.mjs';
import { toolsDown } from './tools-down.mjs';

/**
 * Gives this turn’s app-server Postbox’s skills (agent-plugin.mjs) as an extra skills root, held only in memory, and
 * none to a persona that turned any of them off (designs/architecture/agent-setup.md, “Postbox’s own skills” and
 * “Each persona’s skills”). A Codex without the method answers with an error, and the turn goes on without them, the
 * error logged once (#2017). Says whether Codex took them.
 * @param {(method: string, params?: any) => Promise<any>} request
 * @param {{ remote?: import('./adapter.mjs').RemoteContext | null, env?: NodeJS.ProcessEnv, persona?: any,
 *   log?: (line: string) => void }} [turn]  remote: ctx.remote, for a turn on a host; log: where a failure is said
 */
export async function addPostboxSkills(
  request,
  { remote = null, env = process.env, persona = null, log = (/** @type {string} */ l) => console.error(l) } = {},
) {
  const allOn = postboxSkillsOn(persona).length === POSTBOX_SKILLS.length;
  const root = allOn ? agentSkills(env, remote) : null;
  if (!root) return false;
  return request('skills/extraRoots/set', { extraRoots: [root] }).then(
    () => true,
    (/** @type {any} */ e) => {
      // The turn goes on without the skills, as before, but says why in the server log (#2017): once for each error,
      // so a Codex without the call doesn’t log it on every turn. Only Codex’s own answer, a JSON-RPC error with its
      // numeric code: a turn that ended first (Stop, a crash, a lost host) fails with that error, and doesn’t run.
      if (typeof e?.code !== 'number') return false;
      const why = `${e?.message ?? e}${e?.code === undefined ? '' : ` (${e.code})`}`;
      if (!skillsFailures.has(why)) {
        skillsFailures.add(why);
        log(
          `Postbox couldn’t give ${persona?.handle ? `@${persona.handle}’s` : 'a'} Codex turn its skills: skills/extraRoots/set failed (“${why}”), so the turn runs without them.`,
        );
      }
      return false;
    },
  );
}

/** The skills/extraRoots/set errors already logged in this process, by their text (#2017). */
const skillsFailures = new Set();

/**
 * What thread/start, thread/resume and thread/fork carry besides their own ids: the guide, as developerInstructions,
 * and the MCP approval config when there is one. The guide belongs there: turn/start has no top-level settings field
 * (#584). The conformance probe opens its threads with this too (#585).
 * @param {string} guide @param {any} [mcpConfig]
 */
export const codexOpenConfig = (guide, mcpConfig) => ({ developerInstructions: guide, ...(mcpConfig ? { config: mcpConfig } : {}) });

// Postbox’s skills go on the app-server first, so the thread it opens has them.
// #587: Codex can return a thread id before any rollout exists. Only the recorded missing-rollout resume error
// permits a fresh thread; a failed fork must not silently discard the checkpoint the person requested.
// Then the thread gets the guide Postbox built for this turn, which a resume or a fork doesn’t send (#2006), except on
// a /compact turn (`compact`), which isn’t a prompt.
export async function openCodexThread(ctx, request, open) {
  const { opened, fresh, kind } = await openThread(ctx, request, open);
  // A resume answered without its thread’s id is still that thread, as openAndStart reads it.
  const id = opened?.thread?.id ?? (kind === 'resume' ? open.sourceThreadId : null);
  const guide = open.openConfig?.developerInstructions;
  if (id && guide) await deliverCodexGuide(ctx, request, { id, guide, opened: kind, sourceThreadId: open.sourceThreadId, compact: open.compact });
  return { opened, fresh };
}

/**
 * Starts, forks or resumes the thread, and says which (`kind`), for the guide it still needs. takeBackMs: how long a
 * resume another process holds waits for its holder’s stop (codex-writer.mjs).
 * @returns {Promise<{ opened: any, fresh: boolean, kind: 'start' | 'resume' | 'fork' }>}
 */
async function openThread(ctx, request, { sourceThreadId, fork, cwd, model, openConfig, takeBackMs }) {
  await addPostboxSkills(request, { remote: ctx.remote, persona: ctx.persona });
  const start = () => request('thread/start', { cwd, ...(model ? { model } : {}), ...openConfig });
  if (fork?.turnId && sourceThreadId)
    return {
      opened: await request('thread/fork', { threadId: sourceThreadId, lastTurnId: fork.turnId, excludeTurns: true, ...openConfig }),
      fresh: false,
      kind: 'fork',
    };
  if (!sourceThreadId) return { opened: await start(), fresh: false, kind: 'start' };
  try {
    // Without excludeTurns the answer holds the thread's whole history: past a host's 8 MiB line it never arrives (#1705).
    const resume = () => request('thread/resume', { threadId: sourceThreadId, cwd, excludeTurns: true, ...openConfig });
    // Another app-server on the host may still write it: taken back from the agent’s own earlier turn there (#2081).
    return { opened: await resumeTakingBack(ctx, sourceThreadId, resume, takeBackMs), fresh: false, kind: 'resume' };
  } catch (error) {
    // -32600 is a generic invalid request, with no missing-rollout discriminator. Match the recorded text and exact
    // thread id deliberately: a broader regex would discard saved history on unrelated resume errors (#587).
    if (ctx.signal.aborted || error.code !== -32600 || error.message !== `no rollout found for thread id ${sourceThreadId}`) throw error;
    const cleared = { codexThreadId: null, fork: null, forkFrom: null };
    Object.assign(ctx.state, cleared);
    ctx.saveState(cleared);
    return { opened: await start(), fresh: true, kind: 'start' };
  }
}

// Codex refuses a thread whose required MCP server can’t start (checked with codex-cli 0.167.0, 10 Nov): thread/start
// answers -32603, “… required MCP servers failed to initialize: postbox: handshaking with MCP server failed: …”, with
// several hundred characters of transport detail after it, and sends no startupStatus for the server (#1162). Only
// an entry of that list counts, at its start or after “; ”, not “postbox:” inside another server’s detail.
// lint-allow regex: its only variable part is POSTBOX_SERVER, a constant (“postbox”).
const REQUIRED_FAILED = new RegExp(`required MCP servers failed to initialize: (?:[^;]*; )*${POSTBOX_SERVER}:`);
export const SAID_MAX = 400; // of Codex’s error shown to the person, as for Kiro’s (#489): its transport detail runs long

/**
 * When Codex refused the thread because Postbox’s server didn’t start, a failed step and an error that says so;
 * any other error as it was.
 * @param {any} ctx @param {any} err
 */
export function codexRefusal(ctx, err) {
  if (!REQUIRED_FAILED.test(String(err?.message ?? ''))) return err;
  const said = cleanSaid(String(err.message), SAID_MAX);
  toolsDown(ctx, `Codex couldn’t start Postbox’s tool server, which it needs, so it didn’t start the turn. Codex said: “${said}”`, { ran: false });
  return Object.assign(
    new Error('Postbox’s tools didn’t load: Codex couldn’t start Postbox’s tool server, so it didn’t start this turn. Retry to try again.'),
    // It never reached the agent, though its step opened the turn’s reply (store-outage.mjs, neverReached; #1904).
    { cause: err, notReached: true },
  );
}

/**
 * Codex’s refusal of a request as the person reads it: its words cleaned and cut, as other harnesses’ errors are
 * (#1905, #1938), keeping its JSON-RPC code and the error as Codex gave it in `cause`. Only at the turn’s edge, after
 * the checks that read Codex’s exact words (openCodexThread’s missing rollout, codexRefusal). Anything else as it was.
 * @param {any} err
 */
export function codexSaid(err) {
  if (typeof err?.code !== 'number' || typeof err.message !== 'string') return err;
  return Object.assign(new Error(cleanSaid(err.message, SAID_MAX)), { code: err.code, cause: err });
}

/**
 * Fails the requests a turn is waiting on when a host leaves out a line of Codex's output as too long to send
 * (server/remote/process-receive.mjs's 'cut'). Until the turn starts, Codex's lines are its answers and a few short
 * notices, so the lost line was one of those answers: without this, its request waits for good while the app-server
 * holds the thread, and every later turn on it is refused as "already has an active writer" (#1705). A local
 * app-server never emits 'cut'.
 * @param {import('node:events').EventEmitter} child @param {Map<number, { method: string }>} pending
 * @param {(err: Error) => void} fail @param {() => boolean} opening whether the turn hasn't started yet
 */
export function failOnCutAnswer(child, pending, fail, opening) {
  child.on('cut', ({ offset, next }) => {
    if (!opening() || pending.size === 0) return;
    const methods = [...new Set([...pending.values()].map((x) => x.method))].join(', ');
    fail(new Error(`Codex’s answer to ${methods} was ${next - offset} bytes, too long to send from the host, so the turn didn’t start. Retry to try again.`));
  });
}
