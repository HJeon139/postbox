// Each block type’s JSON Schema, made from the catalog’s own rules (#1319; designs/agent-apps.md, “The block catalog”).
// Pure and node-free, as shared/mcp-tools.mjs, which a host serves, needs (#120).
//
// Keyed by type with anyOf, not oneOf: each type’s schema fixes type to one value, so the two take the same blocks,
// and anyOf is the one every backend’s model API takes (checked for Claude Code and Codex in #1319).

import { CATALOG, COMMON, COMMON_REQUIRED, SCHEMAS } from './catalog.mjs';
import { REVIEW_ENTRIES } from './limits.mjs';
import { OUTDATED } from './review-comments.mjs';
import { ENTRY } from './review-entries.mjs';
import { jsonOf, objectJson } from './schema.mjs';

const TYPES = Object.keys(CATALOG);

/** One type’s JSON Schema: its fields with the common ones, type fixed to it, and its newest version. @param {string} type */
export function typeSchema(type) {
  const { fields, required } = SCHEMAS[/** @type {keyof typeof SCHEMAS} */ (type)];
  const json = objectJson({ ...COMMON, ...fields }, [...COMMON_REQUIRED, ...required]);
  json.properties.type = { type: 'string', enum: [type] };
  json.properties.version = { type: 'integer', minimum: 1, maximum: CATALOG[/** @type {keyof typeof CATALOG} */ (type)] };
  return json;
}

const DESCRIPTION =
  'A block from the catalog, by its type: { id, type, version, title?, fallback, …its fields }. designs/agent-apps.md, “The block catalog”, says what each type shows.';

/**
 * A review carries its images as files, which Postbox reads from the agent’s folder and takes off the block before
 * the catalog checks it (server/review-files.mjs, #780). It also omits what only Postbox writes on a thread from the
 * advertised schema: region.under, which the page fills from the kit (#856), and outdated, set when a revision takes a
 * thread’s text (#2213), with the status it names; and the block’s own revision, which nothing reads, since Postbox counts
 * it, and an agent names the one it read in review_block (#2221). @param {Record<string, any>} json @param {Record<string, any>} files
 */
function forReview(json, files) {
  if (json.properties.type.enum[0] !== 'review') return json;
  const { revision: _r, ...fields } = json.properties;
  const { threads } = fields;
  if (!threads?.items?.properties) return { ...json, properties: { ...fields, files } };
  const { outdated: _o, region, status, ...rest } = threads.items.properties;
  const { under: _u, ...regionProps } = region?.properties ?? {};
  // An agent sends a thread back with the status it read; outdated is Postbox’s, and taken back as stored.
  const props = { ...rest, ...(status ? { status: { ...status, enum: status.enum?.filter((s) => s !== 'outdated') } } : {}) };
  const kept = region ? { ...props, region: { ...region, properties: regionProps } } : props;
  return { ...json, properties: { ...fields, files, threads: { ...threads, items: { ...threads.items, properties: kept } } } };
}

/**
 * show_block’s block. An outcome comes later, by update_block, once the person has answered (#94).
 * @param {Record<string, any>} files  the JSON Schema of a review’s files
 */
export function shownBlock(files) {
  const types = TYPES.map((t) => {
    const { outcome: _, ...properties } = typeSchema(t).properties;
    return forReview({ ...typeSchema(t), properties }, files);
  });
  return { type: 'object', description: DESCRIPTION, anyOf: types };
}

/**
 * A change to one of a review’s threads (review-entries.mjs), as the model reads it. Left out is what’s taken and not
 * needed: the author, always the agent itself, what only Postbox writes, and threadId, another name for id. A region’s
 * fields are in review_block’s description.
 */
function entrySchema() {
  const { threadId: _t, outdated: _o, region: _r, comments, status, ...rest } = jsonOf(ENTRY).properties;
  const { text } = comments.items.properties;
  return {
    type: 'object',
    properties: {
      ...rest,
      region: { type: 'object' },
      status: { ...status, enum: status.enum.filter((/** @type {string} */ s) => s !== OUTDATED) },
      comments: { type: 'array', items: { type: 'object', properties: { text }, required: ['text'] } },
    },
    required: ['id'],
  };
}

/**
 * A whole block again, whatever its type: the fields every type has, with each type’s own left to the agent guide
 * (“Blocks”), which every agent always has, since a harness that loads tools on demand may hold this one without show_block. Both lists of types took a quarter of what every agent’s tools add to each request (#2346),
 * and the catalog checks the block either way (validateBlock), with the type’s example in its refusal.
 */
function wholeAgain() {
  const { id, title, fallback, outcome } = typeSchema('choice').properties;
  return {
    type: 'object',
    description: 'The whole block again, with its type’s fields as your Postbox guide’s “Blocks” lists them.',
    properties: { id, type: { type: 'string', enum: TYPES }, version: { type: 'integer', minimum: 1 }, title, fallback, outcome },
    required: ['id', ...COMMON_REQUIRED.filter((k) => k !== 'id')],
  };
}

/**
 * update_block’s block: a whole block, or { id, threads }, { id, files } (a review’s, its text kept, #2746), { id, outcome }
 * or { id, withdraw }, which server/block-update.mjs reads by shared/block-updates.mjs’s updateKind.
 * @param {Record<string, any>} files  the JSON Schema of a review’s files, as shownBlock takes it
 */
export function updatedBlock(files) {
  const { id, outcome } = typeSchema('choice').properties;
  const threads = { type: 'array', items: entrySchema(), maxItems: REVIEW_ENTRIES };
  return {
    type: 'object',
    description: DESCRIPTION,
    anyOf: [
      wholeAgain(),
      { type: 'object', properties: { id, threads }, required: ['id', 'threads'] },
      { type: 'object', properties: { id, files }, required: ['id', 'files'] },
      { type: 'object', properties: { id, outcome }, required: ['id', 'outcome'] },
      { type: 'object', properties: { id, withdraw: outcome }, required: ['id', 'withdraw'] },
    ],
  };
}
