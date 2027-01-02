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
 * (review-threads.mjs), whatever its format. @param {unknown} block @returns {{ field: string, text: string }[]}
 */
function markdownOf(block) {
  if (!block || typeof block !== 'object') return [];
  const b = /** @type {Record<string, any>} */ (block);
  const own = typeof b.type === 'string' && Object.hasOwn(OWN, b.type) ? OWN[/** @type {keyof typeof OWN} */ (b.type)] : [];
  const content = b.type === 'review' && b.format === 'markdown' ? ['content'] : [];
  const fields = [...own, ...content, ...EVERY].filter((f) => typeof b[f] === 'string').map((field) => ({ field, text: b[field] }));
  for (const thread of Array.isArray(b.threads) ? b.threads : [])
    for (const c of Array.isArray(thread?.comments) ? thread.comments : [])
      if (typeof c?.text === 'string') fields.push({ field: `comment in thread “${clipText(String(thread.id), 64)}”`, text: c.text });
  return fields;
}

/**
 * show_block and update_block, with the block’s diagrams checked first. A block with none is passed on at once, as is
 * one sent while Postbox is closing, which parses nothing new. After the parse, the call is refused as a queued one is
 * when its turn was stopped meanwhile (`late`).
 * @param {'show_block' | 'update_block'} tool @param {unknown} block  as the agent sent it
 * @param {{ closing: () => boolean, late: () => any }} at @param {() => any} call  the tool itself
 */
export function diagramsFirst(tool, block, { closing, late }, call) {
  const diagrams = markdownOf(block).flatMap(({ field, text }) => mermaidBlocks(text).map((d) => ({ field, n: d.index + 1, src: d.src })));
  if (!diagrams.length || closing()) return call();
  return checked(tool, block, diagrams, late, call);
}

/**
 * @param {'show_block' | 'update_block'} tool @param {any} block @param {{ field: string, n: number, src: string }[]} diagrams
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
  const unchecked = found.filter((d) => d.answer === null);
  if (!r?.ok || !unchecked.length) return r;
  const which = unchecked.map((d) => `diagram ${d.n} in its ${d.field}`).join(', ');
  const made = tool === 'show_block' ? 'it’s shown unchecked' : 'the update was made unchecked';
  return {
    ...r,
    message: `${r.message} Postbox couldn’t check ${which} in time, so ${made}: if Mermaid can’t draw one, whoever reads it sees Mermaid’s error in its place, so read its source again.`,
  };
}

/**
 * Why the call was refused: each diagram Mermaid can’t parse, where and why, and what to do.
 * @param {'show_block' | 'update_block'} tool @param {any} block @param {{ field: string, n: number, src: string, answer: any }[]} broken
 */
function refusal(tool, block, broken) {
  const id = clipText(String(block?.id ?? 'this block'), 64);
  const head = tool === 'show_block' ? `Block ${id} wasn’t shown.` : `The update to block ${id} wasn’t made, and the card stays as it was.`;
  const each = broken.map((d) => {
    const { line, said } = brokenAt(d.src, d.answer.error);
    return `Mermaid can’t draw diagram ${d.n} in its ${d.field}${line}, so whoever reads it would see Mermaid’s error in its place. ${said}`;
  });
  return `${head} ${each.join(' ')} Fix ${broken.length > 1 ? 'them' : 'it'} and call ${tool} again.`;
}
