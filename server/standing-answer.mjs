// The standing-ask reader’s answer, each entry checked alone (designs/architecture/walk-away-uat.md, “What stays in
// front of agents”): an entry that doesn’t hold is ignored and the rest apply. An answer is never refused or asked
// again: when it leaves more than the thread’s places, Postbox makes room itself.

import { escapeRegExp } from '../shared/regex.mjs';
import { norm } from './said-words.mjs';
import { KINDS, overflow, SENTENCE_CHARS } from './standing-kept.mjs';
import { wordsOf } from './standing-prompt.mjs';

const WHYS = ['done', 'withdrawn', 'superseded', 'rejected', 'room'];

/** The JSON object in what the model said, or null when there’s none. @param {unknown} text @returns {any} */
export function answerIn(text) {
  const json = /\{[\s\S]*\}/.exec(String(text ?? ''))?.[0];
  try {
    const a = json ? JSON.parse(json) : null;
    return a && typeof a === 'object' && !Array.isArray(a) ? a : null;
  } catch {
    return null; // Not JSON: no answer, as an outage is.
  }
}

/**
 * Whether a quote is in a text word for word, as whole words, whatever its case, quotation marks or spacing (norm),
 * as the write check matches a quote. @param {unknown} quote @param {string} text
 */
export function quotedIn(quote, text) {
  const q = typeof quote === 'string' ? norm(quote) : '';
  if (!/[\p{L}\p{N}]/u.test(q)) return false;
  // lint-allow regex: the quote is escaped.
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(q)}(?:$|[^\\p{L}\\p{N}])`, 'u').test(norm(text));
}

/** @typedef {{ it: any, p: number }} Placed  an item, at its position in the thread */

/**
 * The kept set once the answer’s entries that hold are applied, oldest first, as id → kind and sentence.
 * @param {any} answer  from answerIn @param {{ shown: Map<string, Placed>, kept: Placed[], said: string[], places: number }} read
 *   shown: the person’s items the call read, and the kept ones it was shown; kept: the set before it; said: the
 *   person’s new words it read
 * @returns {Map<string, { p: number, as: string, sentence: string }>}
 */
export function keptAfter(answer, { shown, kept, said, places }) {
  const set = new Map(kept.map(({ it, p }) => [it.id, { p, as: it.kept.as, sentence: it.kept.sentence }]));
  const drops = (Array.isArray(answer.drop) ? answer.drop : []).filter((d) => d && set.has(d.id) && WHYS.includes(d.why));
  // A drop holds only with a quote of the person’s new words, so an agent’s words never end one.
  for (const d of drops) if (d.why !== 'room' && said.some((s) => quotedIn(d.quote, s))) set.delete(d.id);
  for (const k of Array.isArray(answer.keep) ? answer.keep : []) {
    const at = shown.get(k?.id);
    const sentence = typeof k?.sentence === 'string' ? k.sentence.trim() : '';
    if (!at || !KINDS.includes(k.as) || sentence.length > SENTENCE_CHARS || !quotedIn(sentence, wordsOf(at.it))) continue;
    set.set(k.id, { p: at.p, as: k.as, sentence });
  }
  for (const d of drops) {
    const k = d.why === 'room' && set.get(d.id);
    // A rule or a rejection goes only when nothing else can.
    const requestLeft = [...set].some(([id, x]) => id !== d.id && x.as === 'request');
    if (k && set.size > places && (k.as === 'request' || !requestLeft)) set.delete(d.id);
  }
  const sorted = [...set].sort(([, a], [, b]) => a.p - b.p);
  const out = overflow(
    sorted.map(([id, x]) => ({ id, kept: x })),
    places,
  );
  return new Map(sorted.filter(([id]) => !out.has(id)));
}
