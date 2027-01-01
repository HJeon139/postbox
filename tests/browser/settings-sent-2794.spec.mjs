// What a Settings form’s Save sends (#2794): only the fields whose value the person changed, on every form that saves
// an item, and nothing when none did. A field the person didn’t touch is never sent: not a list put back as it was in
// another order, not a persona’s folder when it moves, and not a field another page changed while a save that sent it
// was on its way.

import { expect, test } from '@playwright/test';
import { AGY_CAPABILITIES, AGY_DEFAULT_MODEL } from '../../server/adapters/antigravity-cli.mjs';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code.mjs';
import * as arrange from '../arrange.mjs';
import { startHosts } from './hosts.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { forms, me, openOn, typedBy, writesOf } from './settings-forms.mjs';

/** @type {any} */
let app;
/** @type {any} */
let fake;
/** @type {ReturnType<typeof forms>} */
let F;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('settings-sent-2794'));
  F = forms(app, fake);
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

for (const name of /** @type {const} */ (['profile', 'persona', 'room', 'project', 'host'])) {
  test(`#2794 ${name}: Save sends only the field the person changed`, async ({ page }) => {
    const form = F[name];
    const ctx = await form.setup(page);
    const s = await form.open(page, ctx);
    const sent = writesOf(page);
    const f = form.fields[0];
    await form.input(s, f, ctx).fill(typedBy(name, f, 'A'));
    await form.save(s);
    await expect.poll(() => form.stored(f, ctx)).toBe(typedBy(name, f, 'A'));
    await synced(page, app);
    if (name === 'host') {
      expect(
        sent.map(([m, p]) => `${m} ${p}`),
        'the host alone, none of its folders',
      ).toEqual([`PATCH /api/hosts/${ctx.a}`]);
      expect(sent[0][2]).toEqual({ settings: { helpersAtOnce: 11 } });
      return;
    }
    expect(sent.length, 'one save').toBe(1);
    const body = name === 'profile' ? sent[0][2].profile : sent[0][2];
    expect(Object.keys(body)).toEqual([name === 'project' ? 'url' : f]);
  });
}

test('#2794 host: Save with only a project’s folder changed sends that folder alone', async ({ page }) => {
  const ctx = await F.host.setup();
  const s = await F.host.open(page);
  const sent = writesOf(page);
  await F.host.input(s, 'folder', ctx).fill('/srv/mine');
  await F.host.save(s);
  await expect.poll(() => F.host.stored('folder', ctx)).toBe('/srv/mine');
  await synced(page, app);
  expect(sent).toEqual([['PUT', `/api/projects/${ctx.pid}/hosts/${ctx.a}/folder`, { folder: '/srv/mine' }]]);
});

test('#2794 persona: a tool turned off and on again is no change, so Save sends nothing', async ({ page }) => {
  await page.goto(`${app.origin}/`);
  const known = await page.evaluate(() => import('/app/js/client.mjs').then(({ pageConfig }) => pageConfig().knownTools.map((/** @type {any} */ t) => t[0])));
  const p = app.rt.createPersona({ handle: `tl-${Date.now()}`, tools: known.slice(0, 2) });
  const s = await openOn(app, page, 'personas', p.id);
  const sent = writesOf(page);
  const chip = s.getByRole('button', { name: known[0], exact: true });
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await F.persona.save(s);
  await expect(s.getByRole('textbox', { name: 'What it does' }), 'Save with nothing changed goes back to the list').toBeHidden();
  expect(sent).toEqual([]);
});

test('#2794 persona: moving it to another host doesn’t send the folder it opened with over another page’s', async ({ page }) => {
  const hosts = ['one.example.com', 'two.example.com'].map((name) => app.rt.addHost({ name }).id);
  const made = app.rt.createPersona({ handle: `mv-${Date.now()}` });
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  /** @type {any[]} */
  const bodies = [];
  await page.route('**/api/personas/*', (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  // The form opens on the persona as stored: on the first host, with no folder.
  app.store.emit('persona', { ...app.store.state.personas[made.id], backend: 'codex', model: 'auto', remote: { hostId: hosts[0] }, folder: '' });
  await synced(page, app);
  await page.evaluate((id) => {
    const w = /** @type {any} */ (window);
    w.movedForm = import('/app/js/persona-save.mjs').then(async (m) => ({ m, form: m.openPersona((await import('/app/js/client.mjs')).S().personas[id]) }));
  }, made.id);
  // Another page saves a folder; then the person moves it to the second host and saves.
  app.rt.updatePersona(made.id, { folder: '/srv/theirs' });
  await synced(page, app);
  await page.evaluate(
    async ([id, to]) => {
      const { m, form } = await /** @type {any} */ (window).movedForm;
      const { S } = await import('/app/js/client.mjs');
      const values = { ...form.start, remote: { hostId: to } };
      form.values = () => values;
      await m.savePersona(form, { p: S().personas[id], back() {}, run: {}, paintRun() {}, runBox: document.body });
    },
    [made.id, hosts[1]],
  );
  expect(bodies).toEqual([{ remote: { hostId: hosts[1] } }]);
});

/** A persona on a host, with real backends that run here too, its form open, and another page’s move of it to the mock. @param {import('@playwright/test').Page} page */
async function movedToMock(page) {
  arrange.withAdapter(app.rt, { name: 'claude-code', capabilities: CLAUDE_CODE_CAPABILITIES, deliver: async () => {} });
  arrange.withAdapter(app.rt, { name: 'antigravity-cli', capabilities: { ...AGY_CAPABILITIES, models: [AGY_DEFAULT_MODEL] }, deliver: async () => {} });
  const [one, two] = ['kept', 'next'].map((name) => {
    const { id } = app.rt.addHost({ name: `${name}-${Date.now()}.example.com` });
    fake.set(id, { state: 'connected', backends: ['claude-code', 'antigravity-cli'] });
    return id;
  });
  const { id } = app.rt.createPersona({ handle: `mk-${Date.now()}` });
  app.store.emit('persona', { ...app.store.state.personas[id], backend: 'claude-code', model: 'sonnet', remote: { hostId: one }, folder: '/srv/work' });
  const s = await openOn(app, page, 'personas', id);
  await expect(s.getByLabel('Backend', { exact: true })).toHaveValue('claude-code');
  app.rt.updatePersona(id, { backend: 'mock', remote: null });
  await synced(page, app);
  return { s, one, two, stored: () => app.store.state.personas[id] };
}

test('#2794 persona: a backend picked here after another page moved it to the mock runs where the form shows, not here', async ({ page }) => {
  const { s, one, stored } = await movedToMock(page);
  await s.getByLabel('Backend', { exact: true }).selectOption('antigravity-cli');
  await expect(s, 'the form says so first').toContainText('Another page changed Runs on to “this computer”');
  await F.persona.save(s);
  await expect.poll(() => stored().backend).toBe('antigravity-cli');
  expect(stored().remote, 'on the host the form showed').toEqual({ hostId: one });
});

test('#2794 persona: moved to another host after another page moved it to the mock, it keeps the backend the form shows', async ({ page }) => {
  const { s, two, stored } = await movedToMock(page);
  await s.getByLabel('Runs on', { exact: true }).selectOption(two);
  await expect(s, 'the form says so first').toContainText('Another page changed Backend to “mock”');
  await F.persona.save(s);
  await expect.poll(() => stored().remote).toEqual({ hostId: two });
  expect([stored().backend, stored().model]).toEqual(['claude-code', 'sonnet']);
});

test('#2794 profile: Profile opened again while a save hangs doesn’t send that save’s field again over another page’s later change', async ({ page }) => {
  await F.profile.setup(page);
  let n = 0;
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => {
    release = () => r(undefined);
  });
  /** @type {() => void} */
  let fetched = () => {};
  const handled = new Promise((r) => {
    fetched = () => r(undefined);
  });
  await page.route('**/api/me', async (route) => {
    if (route.request().method() !== 'PUT' || n++ > 0) return route.fallback();
    const response = await route.fetch();
    fetched();
    await gate;
    await route.fulfill({ response });
  });
  let s = await F.profile.open(page);
  await F.profile.input(s, 'pronouns').fill('mine');
  await F.profile.save(s);
  await handled;
  await s.getByRole('tab', { name: 'Appearance' }).click();
  await s.getByRole('tab', { name: 'Profile' }).click();
  s = page.getByRole('dialog', { name: 'Settings' });
  await expect(F.profile.input(s, 'pronouns'), 'opened again from the save on its way').toHaveValue('mine');
  app.store.emit('person', { ...me(app), profile: { ...me(app).profile, pronouns: 'theirs' } });
  await synced(page, app);
  const sent = writesOf(page);
  await F.profile.input(s, 'timezone').fill('Europe/Paris');
  await F.profile.save(s);
  await expect.poll(() => me(app).profile.timezone).toBe('Europe/Paris');
  release();
  await synced(page, app);
  expect(
    sent.map(([, , body]) => body),
    'the time zone alone',
  ).toEqual([{ profile: { timezone: 'Europe/Paris' } }]);
  expect(me(app).profile.pronouns, 'the other page’s later pronouns stay').toBe('theirs');
});
