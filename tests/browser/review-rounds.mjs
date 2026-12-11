// A review driven through many revisions, as real ones run (designs/review-experience.md, “Tests that hold it”): a
// scripted @author and three reviewers, @critic, @perf and @style, on a Markdown draft of about 150 lines with an image
// and a Mermaid diagram. Each round, every reviewer comments on a line and on a quote; then the author replies to the
// open threads, resolves them, and revises the text. Revision 3 deletes a paragraph and revision 5 moves one. The
// review can be in the conversation or in a topic thread, whose turns speak there. Agents act only through
// rt.toolsFor(sessionId, turn): show_block, update_block and review_block.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { png } from '../png.mjs';
import { startPostbox, synced } from './postbox.mjs';

export const REVIEWERS = ['critic', 'perf', 'style'];
/** How many paragraphs the draft has, each one line, with a heading before every sixth. */
const PARAGRAPHS = 60;
/** The paragraph revision 3 deletes, and the one revision 5 moves to after paragraph MOVED_TO. */
export const DELETED = 10;
export const MOVED = 20;
const MOVED_TO = 44;
const WORDS = ['budget', 'latency', 'cache', 'schema', 'rollout', 'queue', 'index', 'quota', 'replica', 'shard'];

/** Paragraph i’s text as written first: its number, and a word of its own, which quotes find. */
const paragraphText = (i) => `Paragraph ${i} explains the ${WORDS[i % WORDS.length]}${i} plan and what it costs.`;

/** The draft at a revision: pure, so a spec can say where any paragraph is. @param {number} revision */
export function draftAt(revision) {
  /** @type {{ i: number, text: string }[]} */
  let paras = Array.from({ length: PARAGRAPHS }, (_v, i) => ({ i, text: paragraphText(i) }));
  for (let r = 2; r <= revision; r++) {
    const touched = paras.find((p) => p.i === (r * 7) % PARAGRAPHS);
    if (touched) touched.text += ` Revised in revision ${r}.`;
    if (r === 3) paras = paras.filter((p) => p.i !== DELETED);
    if (r === 5) {
      const moved = /** @type {{ i: number, text: string }} */ (paras.find((p) => p.i === MOVED));
      paras = paras.filter((p) => p !== moved);
      paras.splice(paras.findIndex((p) => p.i === MOVED_TO) + 1, 0, moved);
    }
  }
  const out = ['# The storage plan', ''];
  for (const [k, p] of paras.entries()) {
    if (k % 6 === 0) out.push(`## Part ${k / 6 + 1}`, '');
    out.push(p.text, '');
    if (k === 8) out.push('![The load chart](figs/load.png)', '');
    if (k === 16) out.push('```mermaid', 'graph TD', '  Client-->Cache', '  Cache-->Store', '```', '');
  }
  return out.join('\n').trimEnd();
}

/** The 1-based line a paragraph is on at a revision, or 0 once it’s gone. @param {number} revision @param {number} i */
export function lineOf(revision, i) {
  const at = draftAt(revision)
    .split('\n')
    .findIndex((t) => t.startsWith(`Paragraph ${i} `));
  return at + 1;
}

/** A comment on a quote: the paragraph’s own word, where it is at a revision. @param {number} revision @param {number} i */
function quoteOn(revision, i) {
  const line = lineOf(revision, i);
  const quote = `${WORDS[i % WORDS.length]}${i}`;
  const col = draftAt(revision).split('\n')[line - 1].indexOf(quote) + 1;
  return { line, col, endLine: line, endCol: col + quote.length - 1, quote };
}

/**
 * Starts a spec’s Postbox with the author, the reviewers and the image the draft shows, in the author’s folder.
 * open(page, title, { topic, revisions }) shows the review in a conversation of its own, or in a topic thread there,
 * drives it to that many revisions, opens the page on it, and returns it with round(), which drives it one revision on.
 * @param {string} name
 */
export async function roundsRoom(name) {
  const app = await startPostbox(name);
  const { rt, store } = app;
  const folder = join(app.root, 'author-folder');
  await mkdir(join(folder, 'figs'), { recursive: true });
  await writeFile(join(folder, 'figs/load.png'), png(320, 120, 0, 0x60));
  const projectId = Object.values(rt.store.state.projects)[0].id;
  store.emit('project', { ...rt.s.projects[projectId], folder });
  // The agents’ turns are scripted here, so what Postbox delivers them asks nothing back.
  arrange.withAdapter(rt, { name: 'mock', async deliver() {} });
  // The demo has some of them already.
  const personas = ['author', ...REVIEWERS].map((handle) => arrange.persona(rt, handle) ?? rt.createPersona({ handle }));
  /**
   * @param {import('@playwright/test').Page} page @param {string} title
   * @param {{ topic?: boolean, revisions?: number }} [opts]  topic: show it in a topic thread; revisions: drive it to
   *   that many before the page opens
   */
  async function open(page, title, { topic = false, revisions = 1 } = {}) {
    const thread = rt.createThread({ projectId, title, personaIds: personas.map((p) => p.id) });
    const r = await shownReview(app, thread, topic);
    r.to(revisions);
    await page.goto(`${app.origin}/#/t/${thread.id}${topic ? `/side/${r.where}` : ''}`);
    await synced(page, app);
    const block = page.locator(`[data-block-item="${r.itemOf().id}"]`);
    await expect(block).toBeVisible();
    return { thread, block, ...r };
  }
  return { app, open };
}

/**
 * The author shows the review in the conversation, or in a topic thread it starts there, and the agents’ rounds on it.
 * @param {any} app @param {any} thread @param {boolean} topic
 */
async function shownReview(app, thread, topic) {
  const { rt, store } = app;
  const sessionOf = (/** @type {string} */ handle) => arrange.agentIn(rt, thread.id, handle);
  let where = thread.id;
  if (topic) {
    const root = arrange.post(rt, thread.id, { kind: 'user', text: 'Draft the storage plan in a thread.' });
    where = rt.startTopic(thread.id, root.id).threadId;
  }
  // A turn that speaks where the review is: its topic thread, or the conversation.
  const tools = (/** @type {string} */ handle) => rt.toolsFor(sessionOf(handle).id, /** @type {any} */ ({ threadId: where }));
  const blockId = `plan-${thread.id}`;
  const base = { id: blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'The storage plan', format: 'markdown' };
  const block = { ...base, content: draftAt(1), files: [{ path: 'figs/load.png' }] };
  const { args, files } = await arrange.blockFiles(rt, sessionOf('author').id, 'show_block', { block });
  const shown = tools('author').show_block(args, { files });
  expect(shown.ok, shown.message).toBe(true);
  const itemOf = () => store.items(where).find((/** @type {any} */ i) => i.kind === 'block' && i.block.id === blockId);
  return { where, blockId, itemOf, tools, ...rounds(base, itemOf, tools) };
}

/**
 * Each round: every reviewer comments on a line and on a quote of the text as it is now; then the author replies to
 * every open thread, resolves it, and revises the text.
 * @param {any} base  the block, without its content @param {() => any} itemOf @param {(handle: string) => any} tools
 */
function rounds(base, itemOf, tools) {
  let revision = 1;
  function comment() {
    for (const [k, handle] of REVIEWERS.entries()) {
      const onLine = lineOf(revision, (revision * 3 + k * 11 + 1) % PARAGRAPHS) || 1;
      const quoted = (revision * 5 + k * 13 + 2) % PARAGRAPHS;
      const comments = [{ line: onLine, text: `@${handle} on line ${onLine} in revision ${revision}: say why.` }];
      if (lineOf(revision, quoted)) comments.push({ ...quoteOn(revision, quoted), text: `@${handle} asks about this in revision ${revision}.` });
      const said = tools(handle).review_block({ blockId: base.id, verdict: k === 0 ? 'request_changes' : 'comment', comments });
      expect(said.ok, said.message).toBe(true);
    }
  }
  function revise() {
    const threads = (itemOf().block.threads ?? []).map((/** @type {any} */ t) =>
      t.status === 'open' ? { ...t, status: 'resolved', comments: [...t.comments, { author: '@author', text: `Done in revision ${revision + 1}.` }] } : t,
    );
    const updated = tools('author').update_block({ block: { ...base, content: draftAt(revision + 1), previous: draftAt(revision), threads } });
    expect(updated.ok, updated.message).toBe(true);
    revision++;
  }
  const round = () => {
    comment();
    revise();
  };
  /** Drives it to a revision, a round at a time. @param {number} n */
  const to = (n) => {
    while (revision < n) round();
  };
  return { comment, revise, round, to, revision: () => revision };
}
