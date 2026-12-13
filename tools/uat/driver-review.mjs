// The UAT driver’s answer to a review block, as a person gives it. Moved out of tools/uat/driver.mjs; the driver’s own
// helpers it reads come in as its first parameter: ev, clickAt, byText and typeInto.

import { js } from '../browser.mjs';
import { ITEM } from './selectors.mjs';

/** What the tester gives for a review’s comments, as its schema has it (tester.mjs). */
export const REVIEW_COMMENTS = {
  type: 'array',
  description:
    'review: comments on lines, by the line number shown beside each line, or replies in a thread, by its line as items show it (“critic on line 12 …”) or the name its buttons give it (“critic’s thread on line 12”). Each has a line or a thread.',
  items: {
    type: 'object',
    properties: { line: { type: 'string' }, thread: { type: 'string' }, text: { type: 'string' } },
    required: ['text'],
  },
};

/**
 * Answers a review block as a person does: a draft comment on each line, in Lines (its gutter button, the box, “Add
 * draft comment”), or a draft reply in the thread it names (its line, which opens it, its Reply, the box, “Add draft
 * reply”, #2215), then the verdict, then Submit review. Request changes and Comment need a comment to say what.
 * @param {string} key
 * @param {{ verdict?: string, comments?: { line?: string, thread?: string, text: string }[] }} review
 */
export async function review({ ev, clickAt, byText, typeInto }, key, { verdict = 'comment', comments = [] } = {}) {
  const names = { approve: 'Approve', request_changes: 'Request changes', comment: 'Comment' };
  if (!names[verdict]) throw new Error(`A review’s verdict is approve, request_changes or comment, not “${verdict}”.`);
  if (verdict !== 'approve' && !comments.length)
    throw new Error('Request changes and Comment need at least one comment on a line or a reply in a thread, saying what to change.');
  const has = (/** @type {string} */ part) => ev(`!!${ITEM(key)}?.querySelector(${js(part)})`);
  // An older revision is read-only, but for Reply in a thread, which goes back to the newest with the thread in it.
  const older = await has('[data-part="revision-back"]');
  if (older && !comments[0]?.thread) throw new Error('An older revision is on screen, and it’s read-only: go back to the newest one first.');
  if (!older && !(await has('[aria-label="Verdict"]'))) throw new Error('That item isn’t a review waiting for an answer.');
  // A Markdown draft opens in Preview (#179); its lines take their comments in Lines.
  const view = `${ITEM(key)}?.querySelector('[aria-label="View"]')`;
  if (comments.some((c) => !c.thread) && (await ev(`!!${view}`))) await clickAt(byText(view, '[role=radio]', 'Lines'), '“Lines”');
  for (const { line, thread, text } of comments) {
    if (thread) {
      await reply({ ev, clickAt, byText, typeInto }, key, thread, text);
      continue;
    }
    const n = String(line)
      .replace(/^line\s*/i, '')
      .trim();
    await clickAt(`${ITEM(key)}?.querySelector(${js(`button[aria-label="Comment on line ${n}"]`)})`, `line ${n}’s comment button`);
    const box = `${ITEM(key)}?.querySelector(${js(`textarea[aria-label="Comment on line ${n}"]`)})`;
    await typeInto(box, String(text), `the comment box on line ${n}`);
    await clickAt(byText(ITEM(key), 'button', 'Add draft comment'), '“Add draft comment”');
  }
  await clickAt(byText(`${ITEM(key)}?.querySelector('[aria-label="Verdict"]')`, '[role=radio]', names[verdict]), `the verdict “${names[verdict]}”`);
  const submit = byText(ITEM(key), 'button', 'Submit review');
  // Dimmed, it says why: the verdict stands already, so the press would do nothing (#2217).
  const off = await ev(`(() => { const el = ${submit}; return el?.getAttribute('aria-disabled') === 'true' ? el.title : ''; })()`);
  if (off) throw new Error(`Submit review is off: ${off}.`);
  await clickAt(submit, '“Submit review”');
}

/**
 * A draft reply in one thread, by the name its controls give it (“critic’s thread on line 12”), the whole name of its
 * Reply, Resolve or Reopen, or its line (“critic on line 12 …”), as items() lists them. A thread is one line until it’s
 * opened (#2217), so one whose Reply isn’t on screen is opened first.
 */
async function reply({ ev, clickAt, byText, typeInto }, key, thread, text) {
  const where = String(thread)
    .replace(/^(reply in|resolve|reopen)\s+/i, '')
    .trim();
  let button = byText(ITEM(key), 'button[data-reply]', `Reply in ${where}`);
  if (!(await ev(`!!${button}`))) {
    const line = byText(ITEM(key), 'button.rv-one', where.replace(/^your thread on /i, 'You on ').replace(/’s thread on /, ' on '));
    const id = await ev(`${line}?.closest('[data-thread]').dataset.thread`);
    if (!id) throw new Error(`Couldn’t find a thread “${where}” in that review. Name it as its line shows it, or as its buttons do.`);
    if (await ev(`${line}.getAttribute('aria-expanded') === 'false'`)) await clickAt(line, `the line of “${where}”`);
    button = `${ITEM(key)}?.querySelector(${js(`button[data-reply="${id}"]`)})`;
  }
  await clickAt(button, `Reply in “${where}”`);
  // The one open box: back from an older revision, the thread is on the line its text is on now, so its name can differ.
  await typeInto(`${ITEM(key)}?.querySelector('textarea[data-new-comment]')`, String(text), `the reply box in “${where}”`);
  await clickAt(byText(ITEM(key), 'button', 'Add draft reply'), '“Add draft reply”');
}
