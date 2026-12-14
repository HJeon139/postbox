// #2064: the person sends while a file uploads. Send was refused (“Still uploading”) until every upload ended, so a
// large file kept the person at the composer and the agent from its turn. Now the message posts at once, its sent
// chip goes on showing the upload’s progress, and the agent’s entry waits until the file lands, or until it didn’t.
// The upload is slowed through Chromium’s network emulation, as attachments-progress.spec.mjs does.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('send-while-uploading');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const SIZE = 6 * 1024 * 1024;

/** A room with the librarian, the page on it, and uploads slowed to about 2 MB a second. @param {any} page @param {string} title */
async function slowRoom(page, title) {
  const { rt } = app;
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title, personaIds: [arrange.persona(rt, 'librarian').id] });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 2 * 1024 * 1024 });
  return t;
}

/** Drops files of SIZE bytes each on the conversation, together, as attachments.spec.mjs does. @param {any} page @param {string[]} names */
const drop = (page, ...names) => dropOf(page, SIZE, names);
/** @param {any} page @param {number} size  of each, in bytes @param {string[]} names */
const dropOf = (page, size, names) =>
  page.evaluate(
    ({ size, names }) => {
      const dt = new DataTransfer();
      for (const name of names) dt.items.add(new File([new Uint8Array(size).fill(7)], name, { type: 'video/quicktime' }));
      const target = /** @type {Element} */ (document.querySelector('.main .transcript'));
      for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    { size, names },
  );

/** The person’s message in the store, by its text. @param {string} threadId @param {string} text */
const message = (threadId, text) => app.rt.store.state.items[threadId]?.find((/** @type {any} */ i) => i.kind === 'user' && i.text === text);

test('#2064 a message sent while its file uploads posts at once, shows the upload going on, and reaches the agent once the file lands', async ({ page }) => {
  const t = await slowRoom(page, 'Send while uploading');
  const [se] = arrange.sessionsIn(app.rt, t.id);
  await drop(page, 'Screen Recording.mov');
  const draftChip = page.locator('.main .composer .attachments .att');
  await expect(draftChip, 'uploading, part of the way').toContainText(/uploading… \d+%/);
  const text = '@librarian here is the recording';
  await page.locator('.main .composer textarea').fill(text);
  await page.locator('.main .composer textarea').press('Enter');
  await expect(page.getByText('Still uploading'), 'Send isn’t refused').toHaveCount(0);
  await expect(draftChip, 'the composer is empty').toHaveCount(0);
  const sent = page.locator('.main .me-card .att', { hasText: 'Screen Recording.mov' });
  await expect(sent, 'the posted message’s chip shows the upload going on').toContainText(/uploading… \d+%/);
  expect(message(t.id, text)?.attachments[0].upload, 'posted with its file on its way').toBe('arriving');
  expect(
    app.rt.delivery
      .inbox(se.id)
      .filter((/** @type {any} */ e) => e.itemId === message(t.id, text).id)
      .map((/** @type {any} */ e) => e.state),
    'the agent’s entry waits for the file',
  ).toEqual(['waiting']);
  await expect(sent, 'once it lands, its size').toContainText(/Screen Recording\.mov · \d+(\.\d)? MB/, { timeout: 20_000 });
  expect(message(t.id, text).attachments[0].fileId, 'the stored file').toBeTruthy();
  await expect
    .poll(() => app.rt.delivery.inbox(se.id).find((/** @type {any} */ e) => e.itemId === message(t.id, text).id)?.state, { message: 'given to the agent' })
    .not.toBe('waiting');
});

test('#2064 stopping a sent message’s upload says on its chip that the file didn’t arrive', async ({ page }) => {
  const t = await slowRoom(page, 'Stopped after sending');
  await drop(page, 'Wrong take.mov');
  await expect(page.locator('.main .composer .attachments .att'), 'uploading').toContainText(/uploading… \d+%/);
  const text = '@librarian sorry, wrong file';
  await page.locator('.main .composer textarea').fill(text);
  await page.locator('.main .composer textarea').press('Enter');
  const sent = page.locator('.main .me-card .att', { hasText: 'Wrong take.mov' });
  await sent.getByRole('button', { name: 'Stop uploading Wrong take.mov' }).click();
  await expect(sent, 'in the person’s own words for it').toContainText('You stopped this upload.');
  await expect(sent, 'its chip says so').toContainText('didn’t arrive');
  expect(message(t.id, text).attachments[0].upload).toBe('failed');
  await expect(page.getByText(/Couldn’t attach/), 'no notice beside the chip').toHaveCount(0);
});

// Critic’s review: the files of one drop upload one after another, and each chip joined the draft only as its upload
// began, so a Send during the first sent it alone, and the rest landed in the emptied composer.
test('#2064 Send during the first of several files sends them all, and leaves none in the composer', async ({ page }) => {
  const t = await slowRoom(page, 'Several files');
  await drop(page, 'Take one.mov', 'Take two.mov');
  const draftChips = page.locator('.main .composer .attachments .att');
  await expect(draftChips.first(), 'the first is uploading').toContainText(/uploading… \d+%/);
  const text = '@librarian both takes';
  await page.locator('.main .composer textarea').fill(text);
  await page.locator('.main .composer textarea').press('Enter');
  await expect
    .poll(() => message(t.id, text)?.attachments.map((/** @type {any} */ a) => a.name), { message: 'the message carries both' })
    .toEqual(['Take one.mov', 'Take two.mov']);
  const sent = page.locator('.main .me-card .att');
  await expect(sent, 'both land').toHaveText([/Take one\.mov · \d/, /Take two\.mov · \d/], { timeout: 30_000 });
  await expect(draftChips, 'nothing came back to the composer').toHaveCount(0);
});

test('#2064 a message the server refuses comes back with its file still uploading, which then goes with the next Send', async ({ page }) => {
  const t = await slowRoom(page, 'Refused while uploading');
  allowPageError(page, /status of 409/);
  await page.route('**/messages', (route) => route.fulfill({ status: 409, json: { error: 'Not now.' } }), { times: 1 });
  await drop(page, 'Back.mov');
  const chip = page.locator('.main .composer .attachments .att');
  await expect(chip).toContainText(/uploading… \d+%/);
  const box = page.locator('.main .composer textarea');
  await box.fill('@librarian here it is');
  await box.press('Enter');
  await expect(page.getByText('Your message didn’t send')).toBeVisible();
  await expect(chip, 'it still says it’s uploading, and goes on').toContainText(/uploading… \d+%/);
  await expect(chip, 'and then is the file').toContainText('6.3 MB', { timeout: 15_000 });
  await box.press('Enter');
  await expect.poll(() => message(t.id, '@librarian here it is')?.attachments?.[0]?.fileId, 'sent as the stored file').toMatch(/^fi_/);
});

test('#2064 Remove on a chip that came back stops its upload', async ({ page }) => {
  await slowRoom(page, 'Removed after a refusal');
  const files = () => Object.values(app.rt.store.state.files).filter((/** @type {any} */ f) => f.name === 'Gone.mov').length;
  allowPageError(page, /status of 409/);
  await page.route('**/messages', (route) => route.fulfill({ status: 409, json: { error: 'Not now.' } }), { times: 1 });
  await drop(page, 'Gone.mov');
  const chip = page.locator('.main .composer .attachments .att');
  await expect(chip).toContainText(/uploading… \d+%/);
  const box = page.locator('.main .composer textarea');
  await box.fill('@librarian this one');
  await box.press('Enter');
  await expect(page.getByText('Your message didn’t send')).toBeVisible();
  const stopped = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/files'));
  await chip.getByRole('button', { name: /Remove/ }).click();
  await stopped;
  await expect(chip).toHaveCount(0);
  expect(files(), 'the server kept nothing of it').toBe(0);
});

test('#2064 with six files dropped one by one, a message still posts at once', async ({ page }) => {
  const t = await slowRoom(page, 'Six drops');
  for (let i = 1; i <= 6; i++) await drop(page, `Part ${i}.mov`);
  const chips = page.locator('.main .composer .attachments .att');
  await expect(chips).toHaveCount(6);
  await expect(chips.first()).toContainText(/uploading… \d+%/);
  const box = page.locator('.main .composer textarea');
  await box.fill('@librarian all six');
  await box.press('Enter');
  await expect.poll(() => message(t.id, '@librarian all six')?.attachments?.length, 'posted while they upload').toBe(6);
  expect(message(t.id, '@librarian all six').attachments.some((/** @type {any} */ a) => a.upload === 'arriving')).toBe(true);
  await expect.poll(() => message(t.id, '@librarian all six').attachments.every((/** @type {any} */ a) => a.fileId), { timeout: 60_000 }).toBe(true);
});

test('#2064 Stop on a sent file still in line behind others ends its wait at once', async ({ page }) => {
  const t = await slowRoom(page, 'Stopped in line');
  for (let i = 1; i <= 4; i++) await drop(page, `Long ${i}.mov`);
  const chips = page.locator('.main .composer .attachments .att');
  await expect(chips.first()).toContainText(/uploading… \d+%/);
  const box = page.locator('.main .composer textarea');
  await box.fill('@librarian these four');
  await box.press('Enter');
  await expect(chips).toHaveCount(0);
  await drop(page, 'Mistake.mov');
  await expect(chips).toHaveCount(1);
  await box.fill('@librarian and this');
  await box.press('Enter');
  const sent = page.locator('.main .me-card .att', { hasText: 'Mistake.mov' });
  await sent.getByRole('button', { name: 'Stop uploading Mistake.mov' }).click();
  await expect(sent, 'while the four still upload').toContainText('didn’t arrive');
  expect(message(t.id, '@librarian these four').attachments.some((/** @type {any} */ a) => a.upload === 'arriving')).toBe(true);
});

test('#2064 a refused message says which file didn’t come back with it', async ({ page }) => {
  allowPageError(page, /status of 409|ERR_FAILED/, { times: 2 });
  await slowRoom(page, 'Lost while refused');
  /** @type {() => void} */
  let refuse = () => {};
  const held = new Promise((/** @type {(v?: any) => void} */ ok) => {
    refuse = ok;
  });
  await page.route('**/api/files', (route) => held.then(() => route.abort()), { times: 1 });
  await drop(page, 'Lost.mov');
  const box = page.locator('.main .composer textarea');
  await box.fill('@librarian here');
  await page.route('**/messages', async (route) => {
    await page.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/files'));
    await route.fulfill({ status: 409, json: { error: 'Not now.' } });
  });
  await box.press('Enter');
  refuse();
  await expect(page.getByText(/Not now\. Lost\.mov didn’t finish uploading, so attach it again\./)).toBeVisible();
  await expect(box).toHaveValue('@librarian here');
});

test('#2064 with another tab open, a message still posts while files upload', async ({ page, context }) => {
  const t = await slowRoom(page, 'Two tabs');
  // The browser’s connections to Postbox are shared by its tabs, and each tab holds one for its events.
  const other = await context.newPage();
  await other.goto(`${app.origin}/#/t/${t.id}`);
  await synced(other, app);
  await page.bringToFront();
  for (let i = 1; i <= 6; i++) await drop(page, `Part ${i}.mov`);
  const chips = page.locator('.main .composer .attachments .att');
  await expect(chips.first()).toContainText(/uploading… \d+%/);
  const box = page.locator('.main .composer textarea');
  await box.fill('@librarian from one tab');
  await box.press('Enter');
  await expect.poll(() => Boolean(message(t.id, '@librarian from one tab')), { message: 'posted before an upload ends', timeout: 2000 }).toBe(true);
});

test('#2064 a small file doesn’t wait behind large ones', async ({ page }) => {
  await slowRoom(page, 'Small beside large');
  for (let i = 1; i <= 3; i++) await drop(page, `Long ${i}.mov`);
  const chips = page.locator('.main .composer .attachments .att');
  await expect(chips.first()).toContainText(/uploading… \d+%/);
  await dropOf(page, 2000, ['note.txt']);
  await expect(chips.filter({ hasText: 'note.txt' })).toContainText('2 KB', { timeout: 2000 });
  await expect(chips.filter({ hasText: 'Long 3.mov' }), 'while the large ones go on').toContainText('uploading…');
});

test('#2064 on a phone, a sent file’s long name, its progress and its Stop all show', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await slowRoom(page, 'Narrow chip');
  for (const name of ['Screen Recording of the whole afternoon.mov', 'IMG_20261214_100233_edited_final_version.mov']) {
    await drop(page, name);
    await expect(page.locator('.composer .attachments .att')).toContainText(/uploading… \d+%/);
    const box = page.locator('.main .composer textarea');
    await box.fill(`@librarian ${name}`);
    await box.press('Enter');
    const sent = page.locator('.main .me-card .att', { hasText: name });
    await expect(sent).toContainText(/uploading…/);
    expect(await sent.evaluate((el) => el.scrollHeight - el.clientHeight), `${name}: its words fit in its box`).toBeLessThanOrEqual(0);
    const stop = sent.getByRole('button', { name: /Stop uploading/ });
    const at = await stop.boundingBox();
    expect((at?.x ?? 999) + (at?.width ?? 0), `${name}: Stop is on the screen`).toBeLessThanOrEqual(375);
    await stop.click();
    await expect(sent).toContainText('didn’t arrive');
  }
});

test('#2064 a sent file the page can’t send says so at once, while another goes on', async ({ page }) => {
  allowPageError(page, /ERR_FAILED/);
  const t = await slowRoom(page, 'Unreadable');
  await drop(page, 'Long.mov');
  await expect(page.locator('.main .composer .attachments .att').first()).toContainText(/uploading… \d+%/);
  // Its request never reaches Postbox, as when the file was deleted on disk while it waited.
  /** @type {() => void} */
  let posted = () => {};
  const sentFirst = new Promise((/** @type {(v?: any) => void} */ ok) => {
    posted = ok;
  });
  await page.route('**/api/files', (route) => sentFirst.then(() => route.abort()), { times: 1 });
  await dropOf(page, 2000, ['notes.log']);
  const box = page.locator('.main .composer textarea');
  await box.fill('@librarian both');
  await box.press('Enter');
  const chip = page.locator('.main .me-card .att', { hasText: 'notes.log' });
  await expect(chip).toContainText('uploading…');
  posted();
  await expect(chip).toContainText('couldn’t be sent');
  expect(message(t.id, '@librarian both').attachments[0].upload, 'the other still uploads').toBe('arriving');
});

test('#2064 a file of ordinary size goes ahead of long ones waiting', async ({ page }) => {
  await slowRoom(page, 'Long beside ordinary');
  await dropOf(page, 26_000_000, ['Long 1.mov']);
  await dropOf(page, 26_000_000, ['Long 2.mov']);
  const chips = page.locator('.main .composer .attachments .att');
  await expect(chips.first()).toContainText(/uploading… \d+%/);
  await dropOf(page, 2_000_000, ['screenshot.png']);
  await expect(chips.filter({ hasText: 'screenshot.png' }), 'beside the first long one').toContainText('2.0 MB', { timeout: 8000 });
  await expect(chips.filter({ hasText: 'Long 2.mov' })).toContainText('uploading…');
});
