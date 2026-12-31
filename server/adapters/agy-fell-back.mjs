// A refusal in Auto is worded when it happens, before Postbox can know agy fell back from Auto: agy says so on stderr,
// and on a host that line reaches the laptop with the turn’s end (server/remote/host/agy-error-line.mjs). So when the
// turn ends and its stderr says so, each call agy refused headless is worded again (#2889).

import { fellBackLine } from '../../shared/agy-fell-back.mjs';
import { refusalOf } from './agy-refusals.mjs';

/**
 * @param {{ tools: Map<string, any> }} st the mapper’s state @param {any} ctx @param {(e: any) => void} emit
 * @param {string} stderr what agy wrote to stderr, as far as the turn kept it
 */
export function rewordRefusals(st, ctx, emit, stderr) {
  const mode = ctx.persona?.permissionMode ?? 'auto';
  const line = mode === 'auto' ? fellBackLine(stderr) : null;
  if (!line) return;
  for (const t of st.tools.values())
    if (t.headless && !t.reworded) {
      t.reworded = true;
      emit({ kind: 'refusal_reworded', id: t.id, detail: refusalOf(mode, line) });
    }
}
