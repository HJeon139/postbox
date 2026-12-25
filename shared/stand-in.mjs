// The stand-in’s rules that read alike on the server and the page (designs/architecture/stand-in.md, #2590): how long
// a wait on the person runs before the stand-in may answer it, the model’s judgment of whether what the person said holds
// the work, and the one shape of a decision it may answer with.

/** How long a wait on the person runs before the stand-in may take it: the owner’s hour (23 December 2026). */
export const STAND_IN_MS = 60 * 60_000;

/** The shortest wait a study may set in place of the hour (POSTBOX_STAND_IN_AFTER_MS), so a look a minute still sees it. */
export const STAND_IN_MIN_MS = 60_000;

/**
 * How the model judged what the person said that bears on the wait (the owner, 23 December 2026: “use AI models to
 * judge and interpret intent”, not a list of words): it holds the work, narrows what the stand-in may decide, or
 * doesn’t bear on it.
 */
export const JUDGMENTS = ['holds', 'narrows', 'none'];

/**
 * The model’s judgment of the person’s intent in its answer, or null when it gave none or one that can’t be read,
 * which Postbox holds as it holds a judgment that the work is held. A hold quotes the person’s words.
 * @param {any} d  the answer’s object @returns {{ judgment: string, quote: string, why: string } | null}
 */
export function intentIn(d) {
  const i = d?.intent;
  if (!i || typeof i !== 'object' || !JUDGMENTS.includes(i.judgment)) return null;
  const quote = words(i.quote, 600);
  const why = words(i.why, WORDS_MAX);
  if (!why || (i.judgment !== 'none' && !quote)) return null;
  return { judgment: i.judgment, quote, why };
}

/** The decisions the stand-in may answer with, and the waits each fits. */
export const FITS = /** @type {const} */ ({
  answer: ['card'],
  review: ['review'],
  message: ['question', 'failed', 'stop', 'end'],
  leave: ['card', 'review', 'question', 'failed', 'stop', 'end'],
});

/** The verdicts it may give a review. */
const VERDICTS = ['approve', 'request_changes', 'comment'];

/** The most it may say in one decision’s words, and in its reasons. */
export const WORDS_MAX = 4000;
const EVIDENCE_MAX = 6;

/** @param {unknown} v @param {number} max */
const words = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * The decision in the stand-in’s answer, checked against the wait it was asked about, or why it isn’t one. Its answer
 * is a JSON object, alone or among other words.
 * @param {string} text  what the model answered @param {'card' | 'review' | 'question' | 'failed' | 'stop' | 'end'} wait
 * @returns {{ ok: true, decision: any } | { ok: false, why: string }}
 */
export function decisionIn(text, wait) {
  const at = text.indexOf('{');
  const end = text.lastIndexOf('}');
  /** @type {any} */
  let d = null;
  try {
    d = at >= 0 && end > at ? JSON.parse(text.slice(at, end + 1)) : null;
  } catch {
    d = null; // Not JSON: refused below with its reason.
  }
  if (!d || typeof d !== 'object') return { ok: false, why: 'The answer held no JSON decision.' };
  const kind = d.decision;
  if (typeof kind !== 'string' || !Object.hasOwn(FITS, kind)) return { ok: false, why: `“${String(kind)}” isn’t a decision the stand-in can make.` };
  if (!(/** @type {readonly string[]} */ (FITS[/** @type {keyof typeof FITS} */ (kind)]).includes(wait)))
    return { ok: false, why: `A ${kind} doesn’t fit a wait on a ${wait}.` };
  const why = words(d.why, WORDS_MAX);
  if (!why) return { ok: false, why: 'The decision gave no reasons.' };
  const evidence = (Array.isArray(d.evidence) ? d.evidence : [])
    .map((e) => words(e, 600))
    .filter(Boolean)
    .slice(0, EVIDENCE_MAX);
  const base = { decision: kind, why, evidence, intent: intentIn(d) };
  if (kind === 'leave') return { ok: true, decision: base };
  if (kind === 'message') {
    const said = words(d.text, WORDS_MAX);
    return said ? { ok: true, decision: { ...base, text: said } } : { ok: false, why: 'A message with no words.' };
  }
  if (kind === 'review') {
    if (!VERDICTS.includes(d.verdict)) return { ok: false, why: 'A review needs a verdict: approve, request_changes or comment.' };
    const said = words(d.text, WORDS_MAX);
    if (d.verdict !== 'approve' && !said) return { ok: false, why: 'A request for changes or a comment needs words.' };
    return { ok: true, decision: { ...base, verdict: d.verdict, text: said } };
  }
  const selected = (Array.isArray(d.selected) ? d.selected : []).filter((s) => typeof s === 'string').slice(0, 20);
  const other = words(d.other, 500);
  if (!selected.length && !other && (typeof d.values !== 'object' || !d.values)) return { ok: false, why: 'An answer that picks nothing.' };
  return { ok: true, decision: { ...base, selected, other, values: typeof d.values === 'object' && d.values ? d.values : null } };
}
