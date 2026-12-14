// #870: a large upload shows its progress. The chip said only “uploading…” until the server answered, so a large
// file looked stuck. Now it says how much has gone, as a percentage. The upload is slowed through Chromium’s own network
// emulation (CDP Network.emulateNetworkConditions), so the progress is there to see without a large file; the drop is
// attachments.spec.mjs’s, a synthetic DragEvent carrying a real File, through the app’s own upload path.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('attachments-progress');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const SIZE = 6 * 1024 * 1024;

test('#870 a large upload shows how much has gone, then the file’s size once it’s attached', async ({ page }) => {
  const { rt } = app;
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title: 'Progress', personaIds: [arrange.persona(rt, 'librarian').id] });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  // About 2 MB a second up: the 6 MB file takes a few seconds, long enough to read its progress.
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 2 * 1024 * 1024 });
  /** Every text the chip shows while it uploads, in order, and where focus was at each step of its progress. */
  const seen = page.evaluate(
    () =>
      new Promise((done) => {
        /** @type {string[]} */
        const texts = [];
        /** @type {string[]} */
        const focus = [];
        const watch = new MutationObserver(() => {
          const chip = document.querySelector('.main .composer .attachments .att');
          const text = chip?.textContent ?? '';
          if (text && texts.at(-1) !== text) {
            texts.push(text);
            if (/uploading… \d+%/.test(text)) focus.push(document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? '');
          }
          if (chip && !/uploading/.test(text)) {
            watch.disconnect();
            done({ texts, focus });
          }
        });
        watch.observe(document.body, { subtree: true, childList: true, characterData: true });
      }),
  );
  await page.evaluate(
    ({ size }) => {
      const file = new File([new Uint8Array(size).fill(7)], 'Screen Recording.mov', { type: 'video/quicktime' });
      const box = /** @type {Element} */ (document.querySelector('.main .transcript')).getBoundingClientRect();
      const target = /** @type {Element} */ (document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      const dt = new DataTransfer();
      dt.items.add(file);
      for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      // A keyboard user on the chip’s Remove button while it uploads.
      /** @type {HTMLElement} */ (document.querySelector('.main .composer .attachments .att button')).focus();
    },
    { size: SIZE },
  );
  const { texts, focus } = /** @type {{ texts: string[], focus: string[] }} */ (await seen);
  expect(new Set(focus), 'focus stays on the Remove button through the progress').toEqual(new Set(['Remove Screen Recording.mov']));
  const percents = texts.map((x) => Number(x.match(/uploading… (\d+)%/)?.[1] ?? Number.NaN)).filter((n) => !Number.isNaN(n));
  expect(percents.length, `the chip showed its progress: ${JSON.stringify(texts)}`).toBeGreaterThan(1);
  // One send here. After a stale-token retry the file is sent again, and its progress starts over (upload-file.mjs).
  expect(percents, 'the progress only goes up').toEqual([...percents].sort((a, b) => a - b));
  expect(percents.every((n) => n >= 0 && n <= 100)).toBe(true);
  await expect(page.locator('.main .composer .attachments .att'), 'once attached, its size').toContainText(/Screen Recording\.mov · \d+(\.\d)? MB/);
  const kept = await page.evaluate((id) => localStorage.getItem(`pb-draft-files-${id}`), t.id);
  expect(kept, 'the draft keeps the upload (draft-attachments.mjs)').toContain('Screen Recording.mov');
  expect(kept, 'a finished upload keeps no progress in the saved draft').not.toContain('percent');
});

/**
 * The page says which conversation is open once it’s drawn, after it has heard every event: with the token made stale
 * before that’s answered, it’s refused too. @param {import('@playwright/test').Page} page
 */
const viewed = (page) => page.waitForResponse((r) => r.url().endsWith('/view'));

test('#870 an upload with a stale page token gets a fresh one and goes through, as the API’s writes do', async ({ page, context }) => {
  const { rt } = app;
  const t = rt.createThread({
    projectId: Object.values(rt.store.state.projects)[0].id,
    title: 'Stale token',
    personaIds: [arrange.persona(rt, 'librarian').id],
  });
  const told = viewed(page);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await told;
  // The token a page held before Postbox restarted with a new one.
  const cookie = (await context.cookies()).find((c) => c.name.startsWith('pb_token_'));
  expect(cookie, 'the page holds a token').toBeTruthy();
  await context.addCookies([{ .../** @type {any} */ (cookie), value: 'stale' }]);
  // The refusal of the stale token, which Chromium logs as a failed resource.
  allowPageError(page, /status of 403/);
  const answers = [];
  page.on('response', (r) => {
    if (r.url().endsWith('/api/files')) answers.push(r.status());
  });
  await page.evaluate(() => {
    const file = new File(['a,b\n1,2\n'], 'pairs.csv', { type: 'text/csv' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const target = /** @type {Element} */ (document.querySelector('.main .transcript'));
    for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect(page.locator('.main .composer .attachments .att', { hasText: 'pairs.csv' }), 'attached').not.toContainText('uploading');
  expect(answers, 'refused once for the token, then stored').toEqual([403, 201]);
});

// The integrator’s review of #2031: Remove on a chip still uploading took the chip away, but the upload went on to its
// end and the server kept the file. Uploads have no size limit since #2015, so a recording dropped by mistake spent
// bandwidth, time and disk for nothing. Remove now stops it, and says nothing about a removal the person made.
test('#870 removing a chip while it uploads stops the upload, keeps nothing, and raises no notice', async ({ page }) => {
  const { rt } = app;
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title: 'Removed', personaIds: [arrange.persona(rt, 'librarian').id] });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 2 * 1024 * 1024 });
  const files = () => Object.values(rt.store.state.files).filter((f) => f.name === 'Dropped by mistake.mov').length;
  /** @type {string[]} */
  const failed = [];
  /** @type {number[]} */
  const answered = [];
  page.on('requestfailed', (r) => r.url().endsWith('/api/files') && failed.push(r.failure()?.errorText ?? ''));
  page.on('response', (r) => r.url().endsWith('/api/files') && answered.push(r.status()));
  await page.evaluate(
    ({ size }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(size).fill(7)], 'Dropped by mistake.mov', { type: 'video/quicktime' }));
      const target = /** @type {Element} */ (document.querySelector('.main .transcript'));
      for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    { size: SIZE },
  );
  const chip = page.locator('.main .composer .attachments .att', { hasText: 'Dropped by mistake.mov' });
  await expect(chip, 'uploading, part of the way').toContainText(/uploading… \d+%/);
  await chip.getByRole('button', { name: 'Remove Dropped by mistake.mov' }).click();
  await expect(chip, 'the chip is gone').toHaveCount(0);
  await expect.poll(() => failed, { message: 'the upload was stopped' }).toEqual(['net::ERR_ABORTED']);
  expect(answered, 'the server never answered it').toEqual([]);
  expect(files(), 'nothing kept').toBe(0);
  await expect(page.getByText(/Couldn’t attach/), 'no notice about a removal the person made').toHaveCount(0);
});

// A Remove can land between the two sends of a stale-token retry, before the second starts: an abort listener added
// then would never fire, so the second send is refused at once instead of sent whole.
test('#870 an upload whose chip was already removed is never sent', async ({ page }) => {
  const { rt } = app;
  const t = rt.createThread({
    projectId: Object.values(rt.store.state.projects)[0].id,
    title: 'Never sent',
    personaIds: [arrange.persona(rt, 'librarian').id],
  });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  /** @type {string[]} */
  const sent = [];
  page.on('request', (r) => r.url().endsWith('/api/files') && sent.push(r.method()));
  const outcome = await page.evaluate(async () => {
    const { uploadFile } = await import('/app/js/upload-file.mjs');
    const removed = new AbortController();
    removed.abort();
    return uploadFile(new File(['x'], 'gone.txt'), () => {}, removed.signal).then(
      () => 'stored',
      (e) => e.name,
    );
  });
  expect(outcome).toBe('AbortError');
  expect(sent, 'no request made').toEqual([]);
});

// Critic’s review of #2031: a Remove while a stale token was fetched again left that fetch running, and if it then
// failed, its TypeError reached the person as “Couldn’t attach”. The fetch now runs under the upload’s signal.
test('#870 removing a chip while its stale token is fetched again sends nothing more and raises no notice', async ({ page, context }) => {
  const { rt } = app;
  const t = rt.createThread({
    projectId: Object.values(rt.store.state.projects)[0].id,
    title: 'Removed at refresh',
    personaIds: [arrange.persona(rt, 'librarian').id],
  });
  const told = viewed(page);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await told;
  const cookie = (await context.cookies()).find((c) => c.name.startsWith('pb_token_'));
  await context.addCookies([{ .../** @type {any} */ (cookie), value: 'stale' }]);
  allowPageError(page, /status of 403/);
  // The token’s fetch is held until the chip is removed, then fails, as a network drop would.
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((done) => {
    release = () => done(undefined);
  });
  await page.route(`${app.origin}/`, async (route) => {
    await held;
    await route.abort('failed').catch(() => {});
  });
  /** @type {number[]} */
  const answers = [];
  page.on('response', (r) => r.url().endsWith('/api/files') && answers.push(r.status()));
  // Every upload request made, answered or not: a second one aborted on its way would show here and not above.
  let sent = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/api/files')) sent++;
  });
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['a,b\n1,2\n'], 'pairs.csv', { type: 'text/csv' }));
    const target = /** @type {Element} */ (document.querySelector('.main .transcript'));
    for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect.poll(() => answers, { message: 'refused once for the token' }).toEqual([403]);
  // The held fetch ends, by its abort or its failure, before the last checks: either way the browser reports it failed.
  const ended = page.waitForEvent('requestfailed', (r) => r.url() === `${app.origin}/`);
  await page.locator('.main .composer .attachments .att').getByRole('button', { name: 'Remove pairs.csv' }).click();
  release();
  await ended;
  await expect(page.locator('.main .composer .attachments .att'), 'the chip is gone').toHaveCount(0);
  await page.unroute(`${app.origin}/`);
  expect(answers, 'refused once, and not answered again').toEqual([403]);
  expect(sent, 'not sent again').toBe(1);
  await expect(page.getByText(/Couldn’t attach/), 'no notice about a removal the person made').toHaveCount(0);
});
