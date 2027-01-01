// What show_block and update_block are given beside their block (#2698): a field of the block sent there, such as a
// review’s files, was dropped without a word, so a review went out without its pictures and its author never knew.
// Postbox, as a call comes (blockFiles, server/review-files.mjs), and a host’s shim (shim-calls.mjs) both ask this, so
// they can’t disagree. Any other extra goes by, as start_agent’s do (server/child-args.mjs).

import { shownBlock, updatedBlock } from './block-json-schema.mjs';

/** Every field the block schemas name, in any type or in an update. */
const FIELDS = new Set([shownBlock({}), updatedBlock({})].flatMap((schema) => schema.anyOf.flatMap((t) => Object.keys(t.properties ?? {}))));

/** What the tool says it didn’t do. */
const NOT_DONE = { show_block: 'The block wasn’t shown.', update_block: 'The update wasn’t applied.' };

/**
 * Why show_block or update_block can’t take these arguments, or null: a field of the block sent beside it, which only
 * `block` is read for. One the block holds too goes by, since the block’s is taken, and a host’s daemon rewrites a
 * review’s files inside it. @param {string} name  the tool @param {unknown} args @returns {string | null}
 */
export function misplacedBlockArgs(name, args) {
  if (!Object.hasOwn(NOT_DONE, name) || args === null || typeof args !== 'object') return null;
  const { block, ...beside } = /** @type {Record<string, unknown>} */ (args);
  const held = block !== null && typeof block === 'object' ? /** @type {Record<string, unknown>} */ (block) : {};
  const keys = Object.keys(beside).filter((k) => FIELDS.has(k) && !Object.hasOwn(held, k));
  if (!keys.length) return null;
  const named = keys.map((k) => `\`${k}\``);
  const list = named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0];
  const go = keys.length > 1 ? 'they go' : 'it goes';
  return `${name} has no top-level ${list}: ${go} inside \`block\`, as block: { id, …, ${keys.join(', ')} }. ${NOT_DONE[/** @type {keyof typeof NOT_DONE} */ (name)]}`;
}
