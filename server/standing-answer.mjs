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

/** Whether a sent value is its field’s default, give or take the spaces around it, which add no words of the person’s. */
const sameAsDefault = (/** @type {unknown} */ value, /** @type {unknown} */ def) =>
  typeof value === 'string' && typeof def === 'string' && value.trim() === def.trim();

/** A form’s fields whose values the person types, rather than picks from the agent’s options. */
const TYPED_FIELDS = new Set(['text', 'longtext']);

/**
 * The words of an item that the person typed, the only ones a keep’s sentence or a drop’s quote may come from: a
 * message’s text, and of an answer to a block only its review comments, a choice’s other and a form’s text fields the
 * person changed from their default. The rest of an answer’s line (“Dismissed:”, a block’s title, a chosen option’s
 * label, a field’s default) is the agent’s words.
 * @param {any} it @param {any} block  the block item it answers, if any @returns {string}
 */
export function typedOf(it, block) {
  if (it.kind !== 'voice') return wordsOf(it);
  const comments = Array.isArray(it.comments) ? it.comments.map((/** @type {any} */ c) => c?.text) : [];
  // The block’s answer only while it’s the one this line says: a later answer to the same block has a line of its own.
  const values = block?.answer?.voice === it.text ? (block.answer.values ?? {}) : {};
  const fields =
    block?.block?.type === 'form' && Array.isArray(block.block.fields)
      ? block.block.fields
          .filter((/** @type {any} */ f) => TYPED_FIELDS.has(f?.kind) && Object.hasOwn(values, f.id) && !sameAsDefault(values[f.id], f.default))
          .map((/** @type {any} */ f) => values[f.id])
      : [];
  // “other” is a choice’s own box; in a form it’s only a field’s id, whose value the fields above already judge.
  const other = block?.block?.type === 'choice' ? values.other : undefined;
  return [...comments, other, ...fields].filter((s) => typeof s === 'string' && s.trim()).join('\n\n');
}

/** @typedef {{ it: any, p: number, typed: string }} Placed  an item, at its position in the thread, and what the person typed in it (typedOf) */
/** @typedef {{ text: string, typed: string }} Said  the person’s new words a call read, and what they typed in that item */

/**
 * The kept set once the answer’s entries that hold are applied, oldest first, as id → kind and sentence.
 * @param {any} answer  from answerIn @param {{ shown: Map<string, Placed>, kept: { it: any, p: number }[], said: Said[], places: number }} read
 *   shown: the person’s items the call read, and the kept ones it was shown; kept: the set before it; said: the
 *   person’s new words it read
 * @returns {Map<string, { p: number, as: string, sentence: string }>}
 */
export function keptAfter(answer, { shown, kept, said, places }) {
  const set = new Map(kept.map(({ it, p }) => [it.id, { p, as: it.kept.as, sentence: it.kept.sentence }]));
  const drops = (Array.isArray(answer.drop) ? answer.drop : []).filter((d) => d && set.has(d.id) && WHYS.includes(d.why));
  // A drop holds only with a quote of the person’s new words that they typed, so an agent’s words never end one, even
  // those an answer’s line repeats.
  for (const d of drops) if (d.why !== 'room' && said.some((s) => quotedIn(d.quote, s.text) && quotedIn(d.quote, s.typed))) set.delete(d.id);
  for (const k of Array.isArray(answer.keep) ? answer.keep : []) {
    const at = shown.get(k?.id);
    const sentence = typeof k?.sentence === 'string' ? k.sentence.trim() : '';
    if (!at || !KINDS.includes(k.as) || sentence.length > SENTENCE_CHARS || !quotedIn(sentence, at.typed)) continue;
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
