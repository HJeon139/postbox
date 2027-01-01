// A host as a badge with its name in the agents list (shared/host-badge.mjs, app/js/agent-host.mjs hostBadge): a long
// SSH destination doesn’t fill the row. The badge is the machine’s name, whole, until the person gives the host a short
// name in its settings, and the row cuts a long one for the eye only; the connection shows in words beside it only when
// it isn’t Connected; and the whole name and line stay in the badge’s tooltip and in what a screen reader hears.

import { expect, test } from '@playwright/test';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';
import { axe, startRemote } from './remote-hosts.mjs';

const DEST = 'me@buildfarm-west-2.corp.example.com';
const MIN = 60_000;

/** @type {Awaited<ReturnType<typeof startRemote>>} */
let started;
let host;
let conv;

test.beforeAll(async () => {
  started = await startRemote('host-badge');
  const { rt, store } = started.app;
  host = rt.addHost({ name: DEST });
  started.hosts.set(host.id, { state: 'connected', failure: null, welcome: null, lastHeard: Date.now() - 2 * MIN, name: host.name });
  store.emit('project', { id: 'pr_badge', name: 'Badge', folder: started.app.root });
  const persona = rt.createPersona({ handle: 'builder', backend: 'claude-code', remote: { hostId: host.id } });
  conv = rt.createThread({ projectId: 'pr_badge', title: 'Badge', personaIds: [persona.id] });
});
test.afterAll(async () => {
  await started?.app.stop();
});
failOnPageErrors(test);

const row = (page) => page.locator('.rail .agent-row').filter({ hasText: 'builder' });
const badge = (page) => row(page).locator('.host-badge');

test('the row shows a short badge for the host, with the whole line in its tooltip and for a screen reader', async ({ page }) => {
  await page.goto(`${started.app.origin}/#/t/${conv.id}`);
  await synced(page, started.app);
  await expect(badge(page)).toHaveText('buildfarm-west-2');
  await expect(badge(page)).toHaveAttribute('title', `buildfarm-west-2: On ${DEST} · Connected · last heard from 2 min ago`);
  await expect(row(page).locator('.host-line .sr-only')).toHaveText(`buildfarm-west-2: On ${DEST} · Connected · last heard from 2 min ago`);
  await expect(row(page).locator('.host-state'), 'Connected needs no words').toHaveCount(0);
  const box = await badge(page).boundingBox();
  expect(box?.width ?? 0, 'the badge stays compact').toBeLessThan(90);
  expect(await axe(page)).toEqual([]);

  started.hosts.set(host.id, { state: 'reconnecting', failure: null, welcome: null, lastHeard: Date.now() - 2 * MIN, name: host.name });
  await synced(page, started.app);
  await expect(row(page).locator('.host-state'), 'a connection that isn’t Connected says so').toHaveText(' Reconnecting');
  started.hosts.set(host.id, { state: 'connected', failure: null, welcome: null, lastHeard: Date.now() - 2 * MIN, name: host.name });
});

test('a short name set in the host’s settings becomes its badge, and clearing it goes back to its machine’s name', async ({ page }) => {
  await page.goto(`${started.app.origin}/#/t/${conv.id}`);
  await synced(page, started.app);
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('hosts')));
  await page.locator(`#ho-${host.id}-edit`).click();
  const field = page.getByLabel('Short name');
  await expect(field, 'empty, it shows the badge it would use').toHaveAttribute('placeholder', 'buildfarm-west-2');
  await field.fill('gpu box');
  await page.locator(`#ho-${host.id}-save`).click();
  await expect.poll(() => started.app.store.state.hosts[host.id].short).toBe('gpu box');
  await page.keyboard.press('Escape');
  await synced(page, started.app);
  await expect(badge(page)).toHaveText('gpu box');

  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('hosts')));
  await page.locator(`#ho-${host.id}-edit`).click();
  await page.getByLabel('Short name').fill('x'.repeat(64));
  await page.locator(`#ho-${host.id}-save`).click();
  await expect(page.locator(`#ho-${host.id}-short-err`), 'a name past 63 characters is refused, under its field').toHaveText(/the most is 63/);
  allowPageError(page, /status of 409/); // the browser logs the refused save itself
  await page.getByLabel('Short name').fill('removed');
  await page.locator(`#ho-${host.id}-save`).click();
  await expect(page.getByText('Another computer already goes by removed.'), 'a name another computer goes by is refused').toBeVisible();
  expect('short' in started.app.store.state.hosts[host.id]).toBe(true);
  await page.getByLabel('Short name').fill('');
  await page.locator(`#ho-${host.id}-save`).click();
  await expect.poll(() => 'short' in started.app.store.state.hosts[host.id]).toBe(false);
  await page.keyboard.press('Escape');
  await synced(page, started.app);
  await expect(badge(page)).toHaveText('buildfarm-west-2');
});

test('#1052 Save with nothing changed keeps a short name stored before the check refused it, with no error', async ({ page }) => {
  // As an earlier Postbox kept it: an emoji with VS16, which a short name now refuses.
  started.app.store.emit('host', { ...started.app.store.state.hosts[host.id], short: '🖥️' });
  await page.goto(`${started.app.origin}/#/t/${conv.id}`);
  await synced(page, started.app);
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('hosts')));
  await page.locator(`#ho-${host.id}-edit`).click();
  await expect(page.getByLabel('Short name')).toHaveValue('🖥️');
  // With nothing changed, Save sends nothing and closes the editor (#2794).
  let patches = 0;
  page.on('request', (r) => {
    if (r.method() === 'PATCH') patches++;
  });
  await page.locator(`#ho-${host.id}-save`).click();
  await expect(page.locator(`#ho-${host.id}-save`), 'the editor closes').toHaveCount(0);
  expect.soft(patches, 'having sent nothing').toBe(0);
  expect(started.app.store.state.hosts[host.id].short, 'the name is kept').toBe('🖥️');
  const { short: _old, ...rest } = started.app.store.state.hosts[host.id];
  started.app.store.emit('host', rest);
});

test('#2716 a host reached by an IP address goes by the name it gave itself, never by part of its address', async ({ page }) => {
  const { rt } = started.app;
  const ip = rt.addHost({ name: 'ubuntu@203.0.113.240' });
  started.hosts.set(ip.id, { state: 'connected', failure: null, welcome: null, lastHeard: Date.now(), name: ip.name });
  const trainer = rt.createPersona({ handle: 'trainer', backend: 'claude-code', remote: { hostId: ip.id } });
  rt.ensureSession(conv.id, trainer.id);
  const ipBadge = page.locator('.rail .agent-row').filter({ hasText: 'trainer' }).locator('.host-badge');
  await page.goto(`${started.app.origin}/#/t/${conv.id}`);
  await synced(page, started.app);
  await expect(ipBadge, 'before it says its name: “host-” and the start of its id').toHaveText(/^host-[a-z0-9]{3}$/);
  const before = await ipBadge.textContent();
  started.hosts.set(ip.id, {
    state: 'connected',
    failure: null,
    welcome: {
      version: 1,
      home: '/home/user',
      node: { path: '/usr/bin/node', version: 'v22.12.0' },
      harnesses: [],
      problems: [],
      turns: [],
      machine: 'GPU-Box.lan',
    },
    lastHeard: Date.now(),
    name: ip.name,
  });
  await expect.poll(() => started.app.store.state.hosts[ip.id].machine, 'kept from its welcome').toBe('gpu-box');
  await synced(page, started.app);
  await expect(ipBadge).toHaveText('gpu-box');
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('hosts')));
  await page.getByText('ubuntu@203.0.113.240', { exact: true }).click();
  await page.locator(`#ho-${ip.id}-edit`).click();
  await expect(page.getByLabel('Short name'), 'the placeholder is that name').toHaveAttribute('placeholder', 'gpu-box');
  const typed = await page.evaluate(
    ([id, name, machine]) =>
      import('/app/js/hosts-short.mjs').then((m) => m.placeholderOf(/** @type {any} */ ({ d: { name: 'ubuntu@203.0.113.99' }, host: { id, name, machine } }))),
    [ip.id, ip.name, 'gpu-box'],
  );
  expect(typed, 'a destination being typed is another machine: its id’s name, not this one’s own').toBe(before);
  await page.keyboard.press('Escape');
});

test('#2716 a host’s whole 63-character name doesn’t break the agents list’s row at 1280 px, nor the page at 375 px, where the list isn’t drawn', async ({
  page,
}) => {
  const { rt } = started.app;
  const long = `gpu${'n'.repeat(57)}-01`;
  expect(long.length).toBe(63);
  const ip = rt.addHost({ name: 'ubuntu@198.51.100.7' });
  const welcome = { version: 1, home: '/home/user', node: { path: '/usr/bin/node', version: 'v22.12.0' }, harnesses: [], problems: [], turns: [] };
  started.hosts.set(ip.id, { state: 'connected', failure: null, welcome: null, lastHeard: Date.now(), name: ip.name });
  const mover = rt.createPersona({ handle: 'mover', backend: 'claude-code', remote: { hostId: ip.id } });
  rt.ensureSession(conv.id, mover.id);
  started.hosts.set(ip.id, { state: 'connected', failure: null, welcome: { ...welcome, machine: long }, lastHeard: Date.now(), name: ip.name });
  await expect.poll(() => started.app.store.state.hosts[ip.id].machine).toBe(long);
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${started.app.origin}/#/t/${conv.id}`);
    await synced(page, started.app);
    const moverRow = page.locator('.rail .agent-row').filter({ hasText: 'mover' });
    const longBadge = moverRow.locator('.host-badge');
    await expect(longBadge, 'drawn as text, whole').toHaveText(long);
    await expect(longBadge, 'its tooltip starts with it whole').toHaveAttribute('title', new RegExp(`^${long}: On ubuntu@198\\.51\\.100\\.7`));
    await expect(moverRow.locator('.host-line .sr-only'), 'and so does what a screen reader hears').toContainText(`${long}: On`);
    if (await longBadge.isVisible()) {
      const box = await longBadge.boundingBox();
      expect(box?.width ?? 0, `the badge stays compact at ${width} px`).toBeLessThan(90);
      const row = await moverRow.boundingBox();
      expect((row?.x ?? 0) + (row?.width ?? 0), `the row stays inside the window at ${width} px`).toBeLessThanOrEqual(width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `nothing runs past the window’s side at ${width} px`).toBe(
      true,
    );
  }
  await page.setViewportSize({ width: 1280, height: 800 });
});

// Last, since it takes the host away.
test('an agent whose host was removed shows “removed”, not a cut of the words that stand for it', async ({ page }) => {
  await page.goto(`${started.app.origin}/#/t/${conv.id}`);
  await synced(page, started.app);
  started.app.store.emit('host', { id: host.id, removed: true });
  await synced(page, started.app);
  await expect(badge(page)).toHaveText('removed');
});
