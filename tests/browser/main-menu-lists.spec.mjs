// The main menu’s lists (#1735, app/js/manage-list.mjs): Rooms and People are managed as every kind is, in a list you
// pick a row in, with one bar in the row of its heading whose + and − act on the pick, and one form at a time.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('main-menu-lists');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

async function menu(page, tab) {
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('tab', { name: tab }).click();
  await settled(page);
  return dialog;
}

/**
 * A list’s controls are in the row of its heading, right of it, above its rows, and end at the list’s right edge: what
 * they act on reads beside them. In a sheet too narrow for them beside the heading they wrap under it, still at the right.
 * @param {import('@playwright/test').Locator} dialog @param {string} heading @param {import('@playwright/test').Locator} list
 * @param {(string | RegExp)[]} names  the controls, in order
 */
async function inHeadingRow(dialog, heading, list, names) {
  const boxOf = async (/** @type {import('@playwright/test').Locator} */ el) =>
    /** @type {{ x: number, y: number, width: number, height: number }} */ (await el.boundingBox());
  // Said in five seconds when the heading isn’t there, and measured once the page holds still.
  await expect(dialog.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  await settled(dialog.page());
  const head = await boxOf(dialog.getByRole('heading', { name: heading, exact: true }));
  const rows = await boxOf(list);
  const signs = [];
  for (const name of names) signs.push(await boxOf(dialog.getByRole('button', { name, exact: typeof name === 'string' })));
  const middle = (/** @type {{ y: number, height: number }} */ b) => b.y + b.height / 2;
  for (const sign of signs) {
    expect(Math.abs(middle(sign) - middle(head)), `${heading}: on the heading’s row`).toBeLessThan(sign.height / 2);
    expect(sign.x, `${heading}: right of the heading`).toBeGreaterThan(head.x + head.width);
    expect(sign.y + sign.height, `${heading}: above the rows`).toBeLessThanOrEqual(rows.y);
  }
  const last = /** @type {{ x: number, width: number }} */ (signs.at(-1));
  expect(Math.abs(last.x + last.width - (rows.x + rows.width)), `${heading}: ends at the list’s right edge`).toBeLessThan(2);
}

test('Rooms: the first row is picked, the arrow keys move the pick, the bar names it, and Enter opens its form', async ({ page }) => {
  const dialog = await menu(page, 'Rooms');
  const rows = dialog.getByRole('listbox', { name: 'Rooms and conversations' }).getByRole('option');
  const titles = Object.values(app.store.state.threads)
    .filter((t) => t.kind !== 'side' && t.kind !== 'topic')
    .map((t) => t.title)
    .sort((a, b) => a.localeCompare(b));
  await expect(rows).toHaveCount(titles.length);
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  // Every control of the list is in view at once: + and −, then what else acts on the pick.
  for (const name of ['New room', `Delete ${titles[0]}…`, `Edit ${titles[0]}`, `Open ${titles[0]}`])
    await expect(dialog.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  await inHeadingRow(dialog, 'Rooms', dialog.getByRole('listbox', { name: 'Rooms and conversations' }), [
    'New room',
    `Delete ${titles[0]}…`,
    `Edit ${titles[0]}`,
    `Open ${titles[0]}`,
  ]);
  await rows.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(rows.nth(1)).toBeFocused();
  await expect(dialog.getByRole('button', { name: `Edit ${titles[1]}`, exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(dialog.getByLabel('Title')).toHaveValue(titles[1]);
  const members = dialog.getByRole('listbox', { name: `Members of ${titles[1]}` });
  await expect(members).toBeVisible();
  await inHeadingRow(dialog, 'Members', members, [
    `Add an agent to ${titles[1]}`,
    /^Remove .* from /u,
    /^Edit /u,
    /^\d+ messages? queued for /u,
    'Select members',
  ]);
  for (const name of ['Save', `Delete ${titles[1]}…`]) await expect(dialog.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  // Back to the list, with the pick kept.
  await dialog.getByRole('button', { name: 'All rooms' }).click();
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
});

test('People: + and − are in view and off, saying why, and Edit goes to your own profile', async ({ page }) => {
  const dialog = await menu(page, 'People');
  const rows = dialog.getByRole('listbox', { name: 'People' }).getByRole('option');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('you');
  await inHeadingRow(dialog, 'People', dialog.getByRole('listbox', { name: 'People' }), ['Add a person', /^Remove /u, 'Edit your profile']);
  for (const name of ['Add a person', /^Remove /]) {
    const sign = dialog.getByRole('button', { name });
    await expect(sign).toHaveAttribute('aria-disabled', 'true');
    await expect(sign).toHaveAttribute('aria-description', 'On this computer, you are the account Postbox runs as. There is no one to add or remove.');
  }
  // The why is in words on the page too: a title shows only under a pointer.
  await expect(dialog.locator('.help', { hasText: 'On this computer, you are the account Postbox runs as. There is no one to add or remove.' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Edit your profile' }).click();
  await expect(dialog.getByRole('tab', { name: 'Profile' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByLabel('Name')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save profile' })).toBeInViewport({ ratio: 1 });
});

test('Hosts: the pick’s status shows under the list, − and Edit name it, + shows New host, and an edit pins Save', async ({ page }) => {
  const [first, second] = ['build.example.com', 'gpu.example.com'];
  for (const name of [first, second]) app.rt.addHost({ name });
  const dialog = await menu(page, 'Hosts');
  const rows = dialog.getByRole('listbox', { name: 'Hosts' }).getByRole('option');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  await expect(rows.first()).toContainText('Not heard from yet');
  // The arrow keys move the pick and focus goes with it, though the tab draws again to show the pick’s status.
  await rows.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(rows.first()).toBeFocused();
  // One host’s card at a time: the pick’s.
  await expect(dialog.getByRole('region', { name: first, exact: true })).toBeVisible();
  await expect(dialog.getByRole('region', { name: second, exact: true })).toHaveCount(0);
  await rows.nth(1).click();
  await expect(dialog.getByRole('region', { name: second, exact: true })).toBeVisible();
  await expect(dialog.getByRole('region', { name: first, exact: true })).toHaveCount(0);
  for (const name of ['Add a host', `Remove ${second}`, `Edit settings for ${second}`])
    await expect(dialog.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  await inHeadingRow(dialog, 'Hosts', dialog.getByRole('listbox', { name: 'Hosts' }), ['Add a host', `Remove ${second}`, `Edit settings for ${second}`]);
  // Edit: the settings open in its card, with Save and Cancel pinned under the sheet, and the bar away.
  await settled(page);
  const headHeight = async () => /** @type {{ height: number }} */ (await dialog.locator('.section-head.pinned').boundingBox()).height;
  const withBar = await headHeight();
  await dialog.getByRole('button', { name: `Edit settings for ${second}`, exact: true }).click();
  for (const name of ['Save', 'Cancel']) await expect(dialog.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Add a host', exact: true })).toHaveCount(0);
  await settled(page);
  expect(await headHeight(), 'the heading’s row keeps its height while the bar is away, so the rows don’t move').toBe(withBar);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog.getByRole('button', { name: `Edit settings for ${second}`, exact: true })).toBeFocused();
  // Another host picked closes an editor left open, without saving, and picking this one again doesn’t bring it back.
  await dialog.getByRole('button', { name: `Edit settings for ${second}`, exact: true }).click();
  await rows.first().click();
  await rows.nth(1).click();
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  // A repaint draws the bar again: a control of it that had focus keeps it.
  await dialog.getByRole('button', { name: 'Add a host', exact: true }).focus();
  app.rt.addHost({ name: 'late.example.com' });
  await expect(rows).toHaveCount(3);
  await expect(dialog.getByRole('button', { name: 'Add a host', exact: true })).toBeFocused();
  // +: the New host form in the list’s place, and back.
  await dialog.getByRole('button', { name: 'Add a host', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'SSH destination' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Add host', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(rows).toHaveCount(0);
  await dialog.getByRole('button', { name: 'All hosts' }).click();
  await expect(rows.nth(1), 'the pick is kept').toHaveAttribute('aria-selected', 'true');
});

// Last in the file: it renames a room and deletes one.
test('Rooms: Save from the list stays in the menu, − asks over it and Cancel returns to it, and Open, + and a delete leave it', async ({ page }) => {
  const { rt } = app;
  const projectId = Object.values(rt.store.state.projects)[0].id;
  const personaIds = [arrange.persona(rt, 'librarian').id];
  const kept = rt.createThread({ projectId, title: 'Zeta keep', personaIds });
  rt.createThread({ projectId, title: 'Zeta gone', personaIds });
  let dialog = await menu(page, 'Rooms');
  const list = () => dialog.getByRole('listbox', { name: 'Rooms and conversations' });
  const row = (title) =>
    list()
      .getByRole('option')
      .filter({ has: page.locator('b', { hasText: new RegExp(`^${title}$`) }) });
  // Save in a room’s form opened from the list goes back to the list, in the menu.
  await row('Zeta keep').click();
  await dialog.getByRole('button', { name: 'Edit Zeta keep', exact: true }).click();
  await dialog.getByLabel('Title').fill('Zeta kept');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row('Zeta kept')).toBeVisible();
  // −: the confirm opens over the menu, and Cancel returns to the list and its −.
  await row('Zeta gone').click();
  const minus = dialog.getByRole('button', { name: 'Delete Zeta gone…', exact: true });
  await minus.click();
  const confirm = page.getByRole('alertdialog', { name: 'Delete the conversation “Zeta gone”?' });
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(row('Zeta gone')).toHaveAttribute('aria-selected', 'true');
  await expect(minus).toBeFocused();
  // Deleted, the menu closes: what it was on is gone.
  await minus.click();
  await confirm.getByRole('button', { name: 'Delete conversation', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  await expect.poll(() => Object.values(rt.store.state.threads).some((t) => t.title === 'Zeta gone')).toBe(false);
  // Open leaves the menu for the room.
  dialog = await menu(page, 'Rooms');
  await row('Zeta kept').click();
  await dialog.getByRole('button', { name: 'Open Zeta kept', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#/t/${kept.id}$`));
  // + leaves it for the New room sheet.
  dialog = await menu(page, 'Rooms');
  await dialog.getByRole('button', { name: 'New room', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'New room' })).toBeVisible();
});

test('Personas and Projects: the bar is in the row of the list’s heading, and stays in view as the rows scroll', async ({ page }) => {
  // More agents than the sheet shows at once, so the list scrolls.
  for (let i = 0; i < 14; i++) app.rt.createPersona({ handle: `extra-${i}`, description: 'One more agent, to make the list long.' });
  const dialog = await menu(page, 'Personas');
  const personas = dialog.getByRole('listbox', { name: 'Personas' });
  const first = await personas.getByRole('option').first().locator('b').textContent();
  await inHeadingRow(dialog, 'Personas', personas, ['New agent', `Delete ${first}…`, `Edit ${first}`, `Retire ${first}`]);
  await personas.getByRole('option').last().scrollIntoViewIfNeeded();
  await expect(personas.getByRole('option').first()).not.toBeInViewport();
  for (const name of ['New agent', `Edit ${first}`]) await expect(dialog.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  // No row shows above the pinned row, and the arrow keys never move the pick behind it.
  await settled(page);
  const boxOf = async (/** @type {import('@playwright/test').Locator} */ el) => /** @type {{ y: number, height: number }} */ (await el.boundingBox());
  const head = await boxOf(dialog.locator('.section-head.pinned'));
  expect.soft(head.y - (await boxOf(dialog.locator('.d-body'))).y, 'the pinned row reaches the top of the sheet’s body').toBeLessThan(1);
  await personas.getByRole('option').last().focus();
  for (let i = 0; i < 17; i++) {
    await page.keyboard.press('ArrowUp');
    await settled(page);
    const pick = await boxOf(personas.getByRole('option', { selected: true }));
    expect.soft(pick.y, `the pick is under the pinned row, ${i + 1} up from the end`).toBeGreaterThanOrEqual(head.y + head.height - 1);
  }
  // Every list that fills its tab keeps its heading’s row in view as it scrolls.
  for (const tab of ['Personas', 'Projects', 'Rooms', 'People', 'Hosts']) {
    await dialog.getByRole('tab', { name: tab }).click();
    await expect(dialog.getByRole('heading', { name: tab, exact: true }).locator('..'), `${tab}’s heading row`).toHaveCSS('position', 'sticky');
  }
  await dialog.getByRole('tab', { name: 'Projects' }).click();
  const projects = dialog.getByRole('listbox', { name: 'Projects' });
  const project = await projects.getByRole('option').first().locator('b').textContent();
  await inHeadingRow(dialog, 'Projects', projects, ['New project', `Delete project ${project}…`, `Edit ${project}`]);
});

for (const width of [1280, 768, 375])
  test(`at ${width} px, three notices over the menu cover no tab and no control of a list: one shows, the newest, on one line`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const dialog = await menu(page, 'Personas');
    // As many as the stack holds, the last a long error: without the rule they reach each list’s heading row.
    await page.evaluate(async () => {
      const { toast } = await import('/app/js/ui.mjs');
      for (const n of [1, 2]) toast({ title: `Added host-${n}.example.com`, text: 'Postbox connects when an agent runs there.' });
      toast({ title: 'Couldn’t save the room', text: 'A room keeps at least one agent, and this would leave it with none. '.repeat(3), level: 'blocking' });
    });
    // All three are there, and announced as they came; one is in sight, on a line each for its title and its text.
    await expect(page.locator('.toast')).toHaveCount(3);
    await expect(page.locator('.toast:visible')).toHaveCount(1);
    await expect(page.locator('.toast:visible')).toContainText('Couldn’t save the room');
    expect(/** @type {{ height: number }} */ (await page.locator('.toast:visible').boundingBox()).height, 'one line each').toBeLessThan(64);
    // What is over a control, read at its center and the middle of each edge, 3 px in: clear of a rounded corner, where
    // a point 2 px in sits a third of a pixel from the curve. All of a bar is read in one look, and a miss says what it hit.
    const covered = (/** @type {import('@playwright/test').Locator} */ controls) =>
      controls.evaluateAll((els) =>
        els.flatMap((el) => {
          const b = el.getBoundingClientRect();
          const [cx, cy] = [b.x + b.width / 2, b.y + b.height / 2];
          return [
            [cx, cy],
            [cx, b.y + 3],
            [cx, b.y + b.height - 3],
            [b.x + 3, cy],
            [b.x + b.width - 3, cy],
          ].flatMap(([x, y]) => {
            const hit = document.elementFromPoint(x, y);
            const name = el.getAttribute('aria-label') ?? el.textContent;
            return el.contains(hit) ? [] : [`${name} at ${Math.round(x)},${Math.round(y)}: ${hit?.tagName}.${hit?.className}`];
          });
        }),
      );
    expect(await covered(dialog.getByRole('button', { name: 'Close' })), 'Close').toEqual([]);
    expect(await covered(dialog.getByRole('tab')), 'the tabs').toEqual([]);
    for (const tab of ['Personas', 'Projects', 'Rooms', 'People']) {
      await dialog.getByRole('tab', { name: tab }).click();
      await settled(page);
      expect(await covered(dialog.getByRole('toolbar').getByRole('button')), `${tab}’s controls`).toEqual([]);
    }
    // The notices are still up, so nothing above passed under an empty stack; and with the sheet closed, all three show.
    await expect(page.locator('.toast')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(page.locator('.toast:visible')).toHaveCount(3);
  });
