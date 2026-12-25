// What a temporary agent runs with, and where (designs/architecture/child-sessions.md, “What it may do”): its harness,
// model and computer, from what its parent named, or the agent it copies; or why it can’t start.

import { hostsCopyRefusal, inHostsCopy } from './adapters/hosts-copy.mjs';
import { codexHomeOf, codexTrustRefusal } from './child-codex-trust.mjs';
import { computerOf } from './child-computer.mjs';
import { copyOf } from './child-copy.mjs';
import { narrowed } from './child-grants.mjs';
import { cantRunOn } from './child-harness.mjs';
import { cantUse } from './child-model.mjs';
import { pickFor } from './child-pick.mjs';
import { childrenHere } from './child-places.mjs';
import { smallModel } from './child-small.mjs';

/**
 * What a child runs with, and where: a copy of a room agent starts on its harness, model and effort, and may do what both
 * may (child-copy.mjs); `computer` puts it on another computer than its parent’s (child-computer.mjs), whose harnesses,
 * models and quota are then the ones asked about. With no model named, and no agent copied, the picker picks (child-pick.mjs).
 * @param {any} rt @param {any} se @param {any} parent @param {any} args @param {any} turn  its parent’s
 */
export async function runsWith(rt, se, parent, { agent, harness, model: named, computer, here, task }, turn) {
  const copy = copyOf(rt, se, parent, agent);
  if (typeof copy === 'string') return { no: copy };
  const where = /** @type {any} */ (computerOf(rt, computer, parent));
  if (where.no) return { no: where.no };
  const { at, moved } = where;
  const like = copy ?? parent;
  const pick = named || copy ? null : await pickFor(rt, { parent, at, harness, task: String(task ?? ''), turn });
  const picked = pick && 'harness' in pick ? pick : null;
  const backend = String(harness || picked?.harness || like.backend);
  const model = named ?? (picked?.size === 'small' ? 'small' : undefined);
  const cant =
    (moved && here === true ? `Only your own computer has your folder, so \`here\` can’t go with \`computer\` ${where.name}.` : null) ??
    cantRunOn(rt, backend, copy ? { ...at, ...narrowed(parent, copy) } : at, moved ? where.name : null) ??
    (await cantUse(rt, backend, { ...like, remote: at.remote }, model)) ??
    hostsCopyRefusal({ backend, hostsCopy: inHostsCopy(parent, at) }) ??
    (inHostsCopy(parent, at) && backend === 'codex' ? await codexTrustRefusal({ codexHome: codexHomeOf(), children: childrenHere(rt) }) : null);
  if (cant) return { no: `No agent started. ${cant}` };
  const small = model === 'small' ? await smallModel(rt, backend, at) : null;
  return { copy, backend, where, at, small, model, effort: picked?.effort, picked: pick?.said ?? '' };
}
