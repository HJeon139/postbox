// The stand-in’s rules that read alike on the server and the page (designs/architecture/stand-in.md, #2590): how long
// a wait on the person runs before the stand-in may answer it, the words in the person’s newest message that hold a
// room as they meant it, and the one shape of a decision it may answer with.

/** How long a wait on the person runs before the stand-in may take it: the owner’s hour (23 December 2026). */
export const STAND_IN_MS = 60 * 60_000;

/** The shortest wait a study may set in place of the hour (POSTBOX_STAND_IN_AFTER_MS), so a look a minute still sees it. */
export const STAND_IN_MIN_MS = 60_000;

/**
 * Words that hold work as the person meant it (the owner, 23 December 2026: “if the end user asks for a pause, the
 * temp synthetic user shouldn't unpause”): a pause, a stop, a wait, a hold, a “don’t”, and a decision they kept for
 * themselves. It reads too much on purpose: a false hold costs a wait the person would have had anyway, a missed one
 * acts against them.
 */
const HOLDS = [
  /\b(pause|paused|pausing|stop|stopped|halt|hold|holding|on hold|freeze|wait|waiting for me)\b/i,
  /\b(don[’']?t|do not|never|no more)\b/i,
  /\b(leave (it|this|that|them|these|those)? ?(for|to) me|i[’']ll (decide|choose|pick|look|review|check|handle)|let me (decide|choose|pick|look|review|check)|ask me|check with me|until i|before i|wait for me|i[’']m back|when i[’']m back)\b/i,
];

/** Whether the person’s words hold the room’s work as they meant it. @param {unknown} text */
export const holdsWork = (text) => typeof text === 'string' && HOLDS.some((re) => re.test(text));

/** The decisions the stand-in may answer with, and the waits each fits. */
export const FITS = /** @type {const} */ ({
  answer: ['card'],
  review: ['review'],
  message: ['question', 'stop', 'end'],
  leave: ['card', 'review', 'question', 'stop', 'end'],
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
 * @param {string} text  what the model answered @param {'card' | 'review' | 'question' | 'stop' | 'end'} wait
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
  const base = { decision: kind, why, evidence };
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
