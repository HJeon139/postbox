// A card’s diagrams, checked with Mermaid’s own parser when its agent shows or updates it (#2975;
// designs/architecture/diagram-legibility.md, “Syntax, checked on the server”). One Mermaid can’t parse refuses the
// call, which says where and why, so no reviewer gets the card with an error in a diagram’s place. One the parser gives
// no answer for in time doesn’t refuse a card that may be good: it’s shown, and the answer says it went unchecked.

import { mermaidBlocks } from '../shared/mermaid-blocks.mjs';
import { parseDiagram } from './diagram-parse.mjs';
import { brokenAt } from './diagram-said.mjs';
import { clipText } from './helpers.mjs';

/** The fields of each type the page draws as Markdown (app/js/blocks.mjs), besides every block’s below. */
const OWN = { card: ['body'], choice: ['prompt'], form: ['prompt'], confirm: ['statement'] };
/** Every block’s: its fallback, drawn when a Postbox can’t read the block (block-invalid.mjs), and an outcome, under its answer. */
const EVERY = ['fallback', 'outcome'];

/**
 * The Markdown a block sent draws, by field: a review’s content in Markdown, and the text of each comment in its threads
 * (review-threads.mjs), whatever its format. `drawn`: the page draws a diagram there; the other fields show its source
 * for now, as blocks.mjs renders them without enhanceMarkdown (#2975, part 3).
 * @param {unknown} block @returns {{ field: string, text: string, drawn: boolean }[]}
 */
function markdownOf(block) {
  if (!block || typeof block !== 'object') return [];
  const b = /** @type {Record<string, any>} */ (block);
  const own = typeof b.type === 'string' && Object.hasOwn(OWN, b.type) ? OWN[/** @type {keyof typeof OWN} */ (b.type)] : [];
  const content = b.type === 'review' && b.format === 'markdown' ? ['content'] : [];
  const fields = [...own, ...content, ...EVERY].filter((f) => typeof b[f] === 'string').map((field) => ({ field, text: b[field], drawn: field === 'content' }));
  for (const thread of Array.isArray(b.threads) ? b.threads : [])
    for (const c of Array.isArray(thread?.comments) ? thread.comments : [])
      if (typeof c?.text === 'string') fields.push({ field: `comment in thread “${clipText(String(thread.id), 64)}”`, text: c.text, drawn: true });
  return fields;
}

/**
 * show_block and update_block, with the block’s diagrams checked first. A block with none is passed on at once, as is
 * one sent while Postbox is closing, which parses nothing new, and one the tool refuses as sent (`sendable`), which
 * then says why in one refusal. After the parse, the call is refused as a queued one is when its turn was stopped
 * meanwhile (`late`).
 * @param {'show_block' | 'update_block'} tool @param {unknown} block  as the agent sent it
 * @param {{ closing: () => boolean, late: () => any, sendable: () => boolean }} at @param {() => any} call  the tool itself
 */
export function diagramsFirst(tool, block, { closing, late, sendable }, call) {
  const diagrams = markdownOf(block).flatMap(({ field, text, drawn }) => mermaidBlocks(text).map((d) => ({ field, drawn, n: d.index + 1, src: d.src })));
  if (!diagrams.length || closing() || !sendable()) return call();
  return checked(tool, block, diagrams, late, call);
}

/**
 * @param {'show_block' | 'update_block'} tool @param {any} block @param {{ field: string, drawn: boolean, n: number, src: string }[]} diagrams
 * @param {() => any} late @param {() => any} call
 */
async function checked(tool, block, diagrams, late, call) {
  /** The parser’s answer for each source once, as a review may repeat a diagram. @type {Map<string, Promise<any>>} */
  const answers = new Map();
  for (const d of diagrams) if (!answers.has(d.src)) answers.set(d.src, parseDiagram(d.src));
  const found = await Promise.all(diagrams.map(async (d) => ({ ...d, answer: await answers.get(d.src) })));
  const broken = found.filter((d) => d.answer?.error);
  if (broken.length) return { ok: false, message: refusal(tool, block, broken) };
  const r = late() ?? (await call());
  const unchecked = found.filter((d) => d.answer === null || d.answer.lost);
  if (!r?.ok || !unchecked.length) return r;
  const which = unchecked.map((d) => `diagram ${d.n} in its ${d.field}`).join(', ');
  // “In time” only when the parser ran out of it: one whose worker died couldn’t be checked at all.
  const inTime = unchecked.every((d) => d.answer === null) ? ' in time' : '';
  const made = tool === 'show_block' ? 'it’s shown unchecked' : 'the update was made unchecked';
  const many = unchecked.length > 1;
  return {
    ...r,
    message: `${r.message} Postbox couldn’t check ${which}${inTime}, so ${made}: Mermaid may not draw ${many ? 'them' : 'it'}, so read ${many ? 'their' : 'its'} source again.`,
  };
}

/**
 * Why the call was refused: each diagram Mermaid can’t parse, where and why, and what to do.
 * @param {'show_block' | 'update_block'} tool @param {any} block @param {{ field: string, drawn: boolean, n: number, src: string, answer: any }[]} broken
 */
function refusal(tool, block, broken) {
  const id = clipText(String(block?.id ?? 'this block'), 64);
  const head = tool === 'show_block' ? `Block ${id} wasn’t shown.` : `The update to block ${id} wasn’t made, and the card stays as it was.`;
  const each = broken.map((d) => {
    const { line, said } = brokenAt(d.src, d.answer.error);
    const seen = d.drawn
      ? ', so whoever reads it would see Mermaid’s error in its place.'
      : '. That field shows a diagram’s source for now, so whoever reads it gets source that won’t draw.';
    return `Mermaid can’t draw diagram ${d.n} in its ${d.field}${line}${seen} ${said}`;
  });
  return `${head} ${each.join(' ')} Fix ${broken.length > 1 ? 'them' : 'it'} and call ${tool} again.`;
}
