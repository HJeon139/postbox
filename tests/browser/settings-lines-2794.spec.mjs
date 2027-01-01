// The lines under a Settings form’s fields that say another page changed them (#2794) are kept current by one stream
// listener for every form on the page (app/js/form-start.mjs, followStored). One form whose lines throw as they’re
// drawn must not stop the others’ from following the stream.

import { expect, test } from '@playwright/test';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('settings-lines-2794');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

test('#2794 one form’s lines that throw leave the other forms’ lines following the stream', async ({ page }) => {
  allowPageError(page, /lines broke for this test/);
  const errors = /** @type {string[]} */ ([]);
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  const shown = await page.evaluate(async () => {
    const { openForm, followStored, otherPageLine } = await import('/app/js/form-start.mjs');
    const { client } = await import('/app/js/client.mjs');
    let theirs = 'start';
    let broken = false;
    /** Two forms on one field, each changed here, whose stored value the test changes as another page would. */
    const make = (/** @type {string} */ key, /** @type {boolean} */ breaks) => {
      const form = openForm(key, { a: 'start' });
      form.values = () => ({ a: 'mine' });
      form.alive = () => true;
      form.stored = () => {
        if (breaks && broken) throw new Error('A form’s lines broke for this test.');
        return { a: theirs };
      };
      const line = otherPageLine('a');
      document.body.append(line);
      followStored([line], form);
      return line;
    };
    make('lines-2794-first', true);
    const second = make('lines-2794-second', false);
    theirs = 'other';
    broken = true;
    client.emit({ type: 'settings' });
    broken = false;
    return { hidden: second.hidden, text: second.textContent };
  });
  expect.soft(shown.hidden, 'the second form’s line shows').toBe(false);
  expect.soft(shown.text, 'with the other page’s value').toContain('“other”');
  expect(errors.join('\n'), 'the first form’s error is reported').toContain('A form’s lines broke for this test.');
});
