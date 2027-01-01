// What a temporary agent runs with, and where (designs/architecture/child-sessions.md, “What it may do”): its harness,
// model and computer, from what its parent named, or the agent it copies; or why it can’t start.

import { hostsCopyRefusal, inHostsCopy } from './adapters/hosts-copy.mjs';
import { codexHomeOf, codexTrustRefusal } from './child-codex-trust.mjs';
import { computerOf } from './child-computer.mjs';
import { copyOf } from './child-copy.mjs';
import { narrowed } from './child-grants.mjs';
import { cantRunOn, sandboxProblem, sandboxRefusal } from './child-harness.mjs';
import { cantUse } from './child-model.mjs';
import { pickFor, pickRefused } from './child-pick.mjs';
import { childrenHere } from './child-places.mjs';
import { smallModel } from './child-small.mjs';

/**
 * What a child runs with, and where: a copy of a room agent starts on its harness, model and effort, and may do what both
 * may (child-copy.mjs); `computer` puts it on another computer than its parent’s (child-computer.mjs), whose harnesses,
 * models and quota are then the ones asked about. With no model named and no agent copied, the picker picks
 * (child-pick.mjs), unless Postbox starts it for a busy agent (busy-handover.mjs), whose task is Postbox’s own words.
 * @param {any} rt @param {any} se @param {any} parent @param {any} args @param {any} turn  its parent’s
 * @param {boolean} [byPostbox]
 */
export async function runsWith(rt, se, parent, { agent, harness, model, computer, here, task }, turn, byPostbox = false) {
  const copy = copyOf(rt, se, parent, agent);
  if (typeof copy === 'string') return { no: copy };
  const where = /** @type {any} */ (computerOf(rt, computer, parent));
  if (where.no) return { no: where.no };
  const named = model || undefined; // an empty model is none
  const on = { copy, where, parent, here };
  // A named harness that can’t run here is refused before anything is paid for (cantStart).
  if (harness && !named) {
    const cant = await cantStart(rt, on, String(harness), undefined);
    if (cant) return { no: `No agent started. ${cant}` };
  }
  const pick = named || copy || byPostbox ? null : await pickFor(rt, { parent, at: where.at, harness, task: String(task ?? ''), turn });
  const picked = pick && 'harness' in pick ? pick : null;
  const plain = String(harness || (copy ?? parent).backend); // as with no pick
  const runs = await runsOn(rt, on, picked ? picked.harness : plain, named ?? (picked?.size === 'small' ? 'small' : undefined));
  if (picked && 'no' in runs) {
    // A new welcome can rule out the pick. The agent needs the advice before choosing an alternative.
    if (sandboxRefusal(rt, picked.harness, where.at)) return runs;
    // The pick couldn’t see this refusal, such as a host’s copy of a folder: the helper starts as with no pick.
    const back = await runsOn(rt, on, plain, undefined);
    return 'no' in back ? back : { ...back, picked: pickRefused(picked.harness, String(runs.no).replace(/^No agent started\. /, '')) };
  }
  return 'no' in runs ? runs : { ...runs, effort: picked?.effort, picked: pick?.said ?? '' };
}

/**
 * Why a child can’t start on a harness and model where its parent asked, or null.
 * @param {any} rt @param {{ copy: any, where: any, parent: any, here: unknown }} on @param {string} backend @param {string | undefined} model
 */
async function cantStart(rt, { copy, where, parent, here }, backend, model) {
  const { at, moved } = where;
  const like = copy ?? parent;
  if (moved && here === true) return `Only your own computer has your folder, so \`here\` can’t go with \`computer\` ${where.name}.`;
  const child = copy ? { ...at, ...narrowed(parent, copy) } : at;
  const hostId = at.remote?.hostId;
  // A disconnected host keeps its old welcome. Check again before moving the parent’s folder there.
  if (hostId && sandboxProblem(backend, child.permissionMode) && rt.hosts && rt.hosts.status(hostId)?.state !== 'connected') {
    try {
      await rt.hosts.ensureWelcome(hostId);
    } catch {
      return sandboxRefusal(rt, backend, child) ?? `Postbox couldn’t reach ${where.name} to check its sandbox. See Settings › Hosts for connection details.`;
    }
  }
  return (
    cantRunOn(rt, backend, child, moved ? where.name : null) ??
    (await cantUse(rt, backend, { ...like, remote: at.remote }, model)) ??
    hostsCopyRefusal({ backend, hostsCopy: inHostsCopy(parent, at) }) ??
    (inHostsCopy(parent, at) && backend === 'codex' ? await codexTrustRefusal({ codexHome: codexHomeOf(), children: childrenHere(rt) }) : null)
  );
}

/**
 * What a child runs with on a harness and model, or why it can’t start there.
 * @param {any} rt @param {{ copy: any, where: any, parent: any, here: unknown }} on @param {string} backend @param {string | undefined} model
 */
async function runsOn(rt, on, backend, model) {
  const cant = await cantStart(rt, on, backend, model);
  if (cant) return { no: `No agent started. ${cant}` };
  const { at } = on.where;
  const small = model === 'small' ? await smallModel(rt, backend, at) : null;
  return { copy: on.copy, backend, where: on.where, at, small, model };
}
