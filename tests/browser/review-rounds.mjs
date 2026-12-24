// A review driven through many revisions, as real ones run (designs/review-experience.md, “Tests that hold it”): a
// scripted @author and three reviewers, @critic, @perf and @style, on a Markdown draft of about 150 lines with an image
// wider than any review and a Mermaid diagram. Each round, every reviewer comments on a line and on a quote, @style at
// length; then the author replies to the open threads, resolves them, and revises the text. Revision 3 deletes a
// paragraph, revision 5 moves one, and revision 7 inserts three near the top. The review can be in the conversation or
// in a topic thread, whose turns speak there. Agents act only through rt.toolsFor(sessionId, turn): show_block,
// update_block and review_block.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { png } from '../png.mjs';
import { reviewIn } from '../review-item.mjs';
import { settled as holdsStill, startPostbox, synced } from './postbox.mjs';

export const REVIEWERS = ['critic', 'perf', 'style'];
/** How many paragraphs the draft has, each one line, with a heading before every sixth. */
const PARAGRAPHS = 60;
/** The paragraph revision 3 deletes, and the one revision 5 moves to after paragraph MOVED_TO. */
export const DELETED = 10;
export const MOVED = 20;
const MOVED_TO = 44;
/** The paragraphs revision 7 inserts after paragraph 2, numbered past the draft’s own so no comment lands on them. */
export const INSERTED = [100, 101, 102];
const WORDS = ['budget', 'latency', 'cache', 'schema', 'rollout', 'queue', 'index', 'quota', 'replica', 'shard'];

/** Paragraph i’s text as written first: its number, and a word of its own, which quotes find. */
const paragraphText = (i) => `Paragraph ${i} explains the ${WORDS[i % WORDS.length]}${i} plan and what it costs.`;

/** The draft at a revision: pure, so a spec can say where any paragraph is. @param {number} revision */
export function draftAt(revision) {
  /** @type {{ i: number, text: string }[]} */
  let paras = Array.from({ length: PARAGRAPHS }, (_v, i) => ({ i, text: paragraphText(i) }));
  for (let r = 2; r <= revision; r++) {
    // Every revision changes the text: one that would touch the deleted paragraph touches the first instead, so the
    // draft is never the same as the one before (#2214: only a content change is a revision).
    const touched = paras.find((p) => p.i === (r * 7) % PARAGRAPHS) ?? paras[0];
    touched.text += ` Revised in revision ${r}.`;
    if (r === 3) paras = paras.filter((p) => p.i !== DELETED);
    if (r === 5) {
      const moved = /** @type {{ i: number, text: string }} */ (paras.find((p) => p.i === MOVED));
      paras = paras.filter((p) => p !== moved);
      paras.splice(paras.findIndex((p) => p.i === MOVED_TO) + 1, 0, moved);
    }
    if (r === 7) paras.splice(3, 0, ...INSERTED.map((i) => ({ i, text: paragraphText(i) })));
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

/** @style’s comment: several paragraphs and a list, as a careful reviewer writes. @param {number} line @param {number} revision */
const longComment = (line, revision) =>
  [
    `@style on line ${line} in revision ${revision}: this paragraph reads well on its own, but it leans on terms the plan hasn’t defined yet.`,
    'Either define them where they first appear, or link to the glossary. A reader who lands here from a search won’t have read the parts above.',
    '- Say what the budget covers.\n- Say who signs off on it.\n- Say when it is reviewed again.',
    'The numbers would also read better in a table, with a row per quarter and the units in the header, so they line up when compared.',
  ].join('\n\n');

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
  // Wider than any review, so it has to fit (#2206).
  await writeFile(join(folder, 'figs/load.png'), png(1600, 120, 0, 0x60));
  const projectId = Object.values(rt.store.state.projects)[0].id;
  store.emit('project', { ...rt.s.projects[projectId], folder });
  // The agents’ turns are scripted here, so what Postbox delivers them asks nothing back.
  arrange.withAdapter(rt, { name: 'mock', async deliver() {} });
  // The demo has some of them already.
  const personas = ['author', ...REVIEWERS].map((handle) => arrange.persona(rt, handle) ?? rt.createPersona({ handle }));
  /**
   * @param {import('@playwright/test').Page} page @param {string} title
   * @param {{ topic?: boolean, revisions?: number, settled?: boolean, content?: string, chosen?: boolean, required?: string[], name?: string }} [opts]  topic: show it in a
   *   topic thread; revisions: drive it to that many before the page opens; settled: then the reviewers settle; content: a draft of the spec’s own, not driven in rounds;
   *   required: whom it names to approve it, and name its title;
   *   chosen: one past revision 1 is in Changes, as if the person chose that view before; false: in none they chose
   */
  async function open(page, title, { topic = false, revisions = 1, settled = false, content = draftAt(1), chosen = revisions > 1, required, name } = {}) {
    const thread = rt.createThread({ projectId, title, personaIds: personas.map((p) => p.id) });
    const r = await shownReview(app, thread, topic, { content, ...(required ? { required } : {}), ...(name ? { title: name } : {}) });
    await r.to(revisions);
    if (settled) await r.settle();
    const key = `pb.review-view.${r.itemOf().id}`;
    // Only in Postbox’s own page: a diagram’s sandboxed frame has no storage.
    const choose = (/** @type {string} */ k) => void (location.protocol === 'http:' && top === self && (localStorage[k] ??= JSON.stringify({ mode: 'lines' })));
    if (chosen) await page.addInitScript(choose, key);
    await page.goto(`${app.origin}/#/t/${thread.id}${topic ? `/side/${r.where}` : ''}`);
    await synced(page, app);
    const block = page.locator(`[data-block-item="${r.itemOf().id}"]`);
    await expect(block).toBeVisible();
    /** One revision on, drawn as agents’ turns are: the reviewers’ comments, the author’s revision, then their re-reviews. */
    const round = async () => {
      await r.comment();
      await synced(page, app);
      await holdsStill(page);
      await r.revise();
      await synced(page, app);
      await holdsStill(page);
      // Settled, the comments leave the draft.
      await r.settle();
      await synced(page, app);
    };
    return { thread, block, ...r, round };
  }
  return { app, open };
}

/**
 * The author shows the review in the conversation, or in a topic thread it starts there, and the agents’ rounds on it.
 * @param {any} app @param {any} thread @param {boolean} topic
 * @param {{ content: string, required?: string[], title?: string }} draft
 */
async function shownReview(app, thread, topic, draft) {
  const { rt } = app;
  const sessionOf = (/** @type {string} */ handle) => arrange.agentIn(rt, thread.id, handle);
  let where = thread.id;
  if (topic) {
    const root = arrange.post(rt, thread.id, { kind: 'user', text: 'Draft the storage plan in a thread.' });
    where = rt.startTopic(thread.id, root.id).threadId;
  }
  const blockId = `plan-${thread.id}`;
  // A turn that speaks where the review is: its topic thread, or the conversation.
  const tools = (/** @type {string} */ handle) => {
    const own = rt.toolsFor(sessionOf(handle).id, /** @type {any} */ ({ threadId: where }));
    // A reviewer says which revision it read, as its turn tells it to.
    return {
      ...own,
      review_block: (/** @type {any} */ args) => own.review_block({ ...(args.blockId === blockId ? { revision: itemOf()?.revision } : {}), ...args }),
    };
  };
  const base = { id: blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'The storage plan', format: 'markdown' };
  const block = { ...base, ...draft, files: [{ path: 'figs/load.png' }] };
  const { args, ...given } = await arrange.blockFiles(rt, sessionOf('author').id, 'show_block', { block });
  const shown = tools('author').show_block(args, given);
  expect(shown.ok, shown.message).toBe(true);
  const itemOf = () => reviewIn(rt, where, blockId);
  /** The author replies in every thread, in place. @param {string} text */
  const reply = async (text) => {
    const { content, threads } = itemOf().block;
    const said = threads.map((/** @type {any} */ t) => ({ ...t, comments: [...t.comments, { author: '@author', text }] }));
    const replied = await tools('author').update_block({ block: { ...base, content, threads: said } });
    expect(replied.ok, replied.message).toBe(true);
  };
  /** The author revises it to a text of the spec’s own, outside the rounds. @param {string} text @param {string} previous */
  const reviseTo = async (text, previous) => {
    const revised = await tools('author').update_block({ block: { ...base, content: text, previous } });
    expect(revised.ok, revised.message).toBe(true);
  };
  return { where, blockId, itemOf, tools, reply, reviseTo, ...rounds(base, itemOf, tools) };
}

/**
 * Each round: every reviewer comments on a line and on a quote of the text as it is now; then the author replies to
 * every open thread, resolves it, and revises the text.
 * @param {any} base  the block, without its content @param {() => any} itemOf @param {(handle: string) => any} tools
 */
function rounds(base, itemOf, tools) {
  let revision = 1;
  /** How many comments the reviewers sent, each a thread of its own. */
  let sent = 0;
  async function comment() {
    for (const [k, handle] of REVIEWERS.entries()) {
      const onLine = lineOf(revision, (revision * 3 + k * 11 + 1) % PARAGRAPHS) || 1;
      const quoted = (revision * 5 + k * 13 + 2) % PARAGRAPHS;
      const comments = [
        { line: onLine, text: handle === 'style' ? longComment(onLine, revision) : `@${handle} on line ${onLine} in revision ${revision}: say why.` },
      ];
      if (lineOf(revision, quoted)) comments.push({ ...quoteOn(revision, quoted), text: `@${handle} asks about this in revision ${revision}.` });
      const said = await tools(handle).review_block({ blockId: base.id, verdict: k === 0 ? 'request_changes' : 'comment', comments });
      expect(said.ok, said.message).toBe(true);
      sent += comments.length;
    }
  }
  /** @perf comments on every other paragraph, on its line or its quote in turn: a tall draft, with no line’s threads filling the view. */
  async function spread() {
    const at = Array.from({ length: PARAGRAPHS }, (_v, i) => i).filter((i) => i % 2 && lineOf(revision, i));
    const comments = at.map((i) => ({
      ...(i % 4 === 1 ? { line: lineOf(revision, i) } : quoteOn(revision, i)),
      text: `@perf on paragraph ${i} in revision ${revision}: how much?`,
    }));
    const said = await tools('perf').review_block({ blockId: base.id, verdict: 'comment', comments });
    expect(said.ok, said.message).toBe(true);
    sent += comments.length;
  }
  async function revise() {
    const threads = (itemOf().block.threads ?? []).map((/** @type {any} */ t) =>
      t.status === 'open' ? { ...t, status: 'resolved', comments: [...t.comments, { author: '@author', text: `Done in revision ${revision + 1}.` }] } : t,
    );
    const updated = await tools('author').update_block({ block: { ...base, content: draftAt(revision + 1), previous: draftAt(revision), threads } });
    expect(updated.ok, updated.message).toBe(true);
    revision++;
  }
  /** Each reviewer resolves its threads the author addressed, as its re-review does (#2216). */
  const settle = async () => {
    for (const handle of REVIEWERS) {
      const mine = itemOf().block.threads.filter((/** @type {any} */ t) => t.status === 'addressed' && t.comments[0].author === `@${handle}`);
      if (!mine.length) continue;
      const said = await tools(handle).review_block({ blockId: base.id, resolve: mine.map((/** @type {any} */ t) => t.id) });
      expect(said.ok, said.message).toBe(true);
    }
  };
  const round = async () => {
    await comment();
    await revise();
  };
  /** Drives it to a revision, a round at a time. @param {number} n */
  const to = async (n) => {
    while (revision < n) await round();
  };
  return { comment, spread, revise, settle, round, to, revision: () => revision, sent: () => sent };
}

/**
 * The border of an element, and its color by the token it’s meant to be. Read with expect.poll: a redraw can replace the
 * block between the locator and the read, and a detached element’s computed border is empty.
 * @param {import('@playwright/test').Locator} el @param {string} token
 */
export const border = (el, token) =>
  el.evaluate((/** @type {HTMLElement} */ e, t) => {
    const probe = document.createElement('i');
    probe.style.color = `var(${t})`;
    e.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    const { borderTopWidth, borderTopColor, borderTopStyle } = getComputedStyle(e);
    return [borderTopWidth, borderTopColor === want, borderTopStyle];
  }, token);
