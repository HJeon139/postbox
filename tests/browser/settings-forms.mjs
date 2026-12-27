// The Settings forms that save an item (#2794), one way to reach each: Profile, a persona, a room, a project and a
// host’s editor. Each says how to make its item, open its form on a page, find a field, save, and read what’s stored,
// so a spec can hold every form to one rule.

import { expect } from '@playwright/test';
import { freshHost } from './hosts.mjs';
import { synced } from './postbox.mjs';

/** @typedef {import('@playwright/test').Page} Page @typedef {import('@playwright/test').Locator} Locator */

export const HOST = 'alpha.example.com';

/** Settings opened on a tab, once the page has heard everything. @param {any} app @param {Page} page @param {string} tab @param {string | null} [id] */
export async function openOn(app, page, tab, id = null) {
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate(([tab, id]) => import('/app/js/sheets.mjs').then((m) => m.openSettings(tab ?? undefined, id)), [tab, id]);
  return page.getByRole('dialog', { name: 'Settings' });
}

/** The one looking, as stored, once they’ve saved a profile. @param {any} app */
export const me = (app) => Object.values(app.store.state.people)[0];

/** The project every page starts with. @param {any} app */
const project = (app) => Object.values(app.store.state.projects)[0];

/** Profile. @param {any} app */
const profileForm = (app) => ({
  /** @param {Page} page */
  async setup(page) {
    await page.goto(`${app.origin}/`);
    await synced(page, app);
    const person = await page.evaluate(() => import('/app/js/profile-tab.mjs').then((m) => m.me()));
    const { unsaved: _, ...rest } = person;
    app.store.emit('person', { ...rest, createdAt: Date.now(), profile: { name: 'Base', pronouns: 'p0', timezone: 'tz0' } });
    return {};
  },
  /** @param {Page} page */
  async open(page) {
    const s = await openOn(app, page, 'profile');
    await expect(s.getByRole('textbox', { name: 'Name' })).toHaveValue('Base');
    return s;
  },
  fields: ['pronouns', 'timezone', 'name'],
  /** @param {Locator} s @param {string} f */
  input: (s, f) => s.getByRole('textbox', { name: { pronouns: 'Pronouns', timezone: 'Time zone', name: 'Name' }[f], exact: true }),
  save: (/** @type {Locator} */ s) => s.getByRole('button', { name: 'Save profile' }).click(),
  stored: (/** @type {string} */ f) => me(app)?.profile?.[f] ?? '',
  theirs: (/** @type {string} */ f, /** @type {string} */ v) => app.store.emit('person', { ...me(app), profile: { ...me(app).profile, [f]: v } }),
  url: '**/api/me',
  method: 'PUT',
});

/** A persona’s form. @param {any} app */
const personaForm = (app) => ({
  async setup() {
    const p = app.rt.createPersona({ handle: `fm-${Date.now()}`, description: 'd0', instructions: 'i0' });
    return { id: p.id };
  },
  open: (/** @type {Page} */ page, /** @type {any} */ ctx) => openOn(app, page, 'personas', ctx.id),
  fields: ['description', 'instructions'],
  /** @param {Locator} s @param {string} f */
  input: (s, f) => s.getByRole('textbox', { name: f === 'description' ? 'What it does' : 'Instructions' }),
  save: (/** @type {Locator} */ s) => s.getByRole('button', { name: 'Save', exact: true }).click(),
  stored: (/** @type {string} */ f, /** @type {any} */ ctx) => app.store.state.personas[ctx.id][f] ?? '',
  theirs: (/** @type {string} */ f, /** @type {string} */ v, /** @type {any} */ ctx) => app.rt.updatePersona(ctx.id, { [f]: v }),
  url: '**/api/personas/*',
  method: 'PATCH',
});

/** A room’s form. @param {any} app */
const roomForm = (app) => ({
  async setup() {
    const title = `Room ${Date.now()}`;
    app.rt.createThread({ projectId: project(app).id, title, personaIds: [] });
    return { id: /** @type {any} */ (Object.values(app.store.state.threads).find((t) => t.title === title)).id };
  },
  open: (/** @type {Page} */ page, /** @type {any} */ ctx) => openOn(app, page, 'rooms', ctx.id),
  fields: ['title'],
  input: (/** @type {Locator} */ s) => s.getByRole('textbox', { name: 'Title' }),
  save: (/** @type {Locator} */ s) => s.getByRole('button', { name: 'Save', exact: true }).click(),
  stored: (/** @type {string} */ _f, /** @type {any} */ ctx) => app.store.state.threads[ctx.id].title,
  theirs: (/** @type {string} */ _f, /** @type {string} */ v, /** @type {any} */ ctx) => app.rt.threads.rename(ctx.id, v),
  url: '**/api/threads/*',
  method: 'PATCH',
});

/** A project’s form. @param {any} app */
const projectForm = (app) => ({
  async setup() {
    const pr = project(app);
    app.store.emit('project', { ...app.store.state.projects[pr.id], pushUrl: 'https://example.com/zero.git' });
    return { id: pr.id };
  },
  /** @param {Page} page */
  async open(page) {
    const s = await openOn(app, page, 'projects');
    await s
      .getByRole('option')
      .filter({ hasText: project(app).name })
      .dblclick();
    return s;
  },
  fields: ['url'],
  input: (/** @type {Locator} */ s) => s.getByRole('textbox', { name: 'Repository to push to' }),
  save: (/** @type {Locator} */ s) => s.getByRole('button', { name: 'Save', exact: true }).click(),
  stored: (/** @type {string} */ _f, /** @type {any} */ ctx) => app.store.state.projects[ctx.id].pushUrl ?? '',
  theirs: (/** @type {string} */ _f, /** @type {string} */ v, /** @type {any} */ ctx) =>
    app.store.emit('project', { ...app.store.state.projects[ctx.id], pushUrl: v }),
  url: '**/api/projects/*/push-url',
  method: 'PUT',
});

/** A host’s editor. @param {any} app @param {any} fake */
const hostForm = (app, fake) => ({
  async setup() {
    const a = freshHost(app, fake, HOST);
    fake.set(a, { state: 'disconnected' });
    return { a, pid: project(app).id };
  },
  /** @param {Page} page */
  async open(page) {
    const s = await openOn(app, page, 'hosts');
    await s.getByRole('button', { name: `Edit settings for ${HOST}` }).click();
    return s;
  },
  fields: ['helpersAtOnce', 'nodePath', 'folder'],
  /** @param {Locator} s @param {string} f @param {any} ctx */
  input: (s, f, ctx) => {
    if (f === 'folder') return s.locator(`#ho-${ctx.a}-pf-${ctx.pid}`);
    if (f === 'short') return s.getByRole('textbox', { name: 'Short name', exact: true });
    if (f === 'helpersAtOnce') return s.getByRole('spinbutton', { name: 'Temporary agents at work at once', exact: true });
    return s.getByRole('textbox', { name: 'Node’s path', exact: true });
  },
  save: (/** @type {Locator} */ s) => s.getByRole('button', { name: 'Save', exact: true }).click(),
  /** @param {string} f @param {any} ctx */
  stored: (f, ctx) => {
    if (f === 'folder') return app.store.state.projects[ctx.pid].hostFolders?.[ctx.a] ?? '';
    if (f === 'short') return app.store.state.hosts[ctx.a].short ?? '';
    return String(app.store.state.hosts[ctx.a].settings?.[f] ?? '');
  },
  /** @param {string} f @param {string} v @param {any} ctx */
  theirs: (f, v, ctx) => {
    if (f === 'folder') {
      const pr = app.store.state.projects[ctx.pid];
      return app.store.emit('project', { ...pr, hostFolders: { ...pr.hostFolders, [ctx.a]: v } });
    }
    const host = app.store.state.hosts[ctx.a];
    if (f === 'short') return app.store.emit('host', { ...host, short: v });
    app.store.emit('host', { ...host, settings: { ...host.settings, [f]: f === 'helpersAtOnce' ? Number(v) : v } });
  },
  url: '**/api/hosts/*',
  method: 'PATCH',
});

/**
 * Each form: setup makes its item and gives what its other steps need (ctx), open shows the form, input finds a field,
 * stored reads a field as stored, theirs stores a field as another page does, and url and method name its save’s
 * request.
 * @param {any} app @param {any} fake
 */
export const forms = (/** @type {any} */ app, /** @type {any} */ fake) => ({
  profile: profileForm(app),
  persona: personaForm(app),
  room: roomForm(app),
  project: projectForm(app),
  host: hostForm(app, fake),
});

/** A value for a field of a form, by who sets it: A, B or C. @param {string} form @param {string} f @param {string} who */
export const typedBy = (form, f, who) => {
  if (form === 'host' && f === 'helpersAtOnce') return /** @type {Record<string, string>} */ ({ A: '11', B: '12', C: '13' })[who];
  if (form === 'host' && f === 'nodePath') return `/opt/${who}/bin/node`;
  if (form === 'host' && f === 'folder') return `/srv/${who}`;
  if (form === 'host' && f === 'short') return `s${who.toLowerCase()}`;
  if (form === 'project') return `https://example.com/${who}.git`;
  return `${f}-${who}`;
};

/** Each write the page makes to the API from now on, as [method, path, body]. @param {Page} page */
export function writesOf(page) {
  /** @type {[string, string, any][]} */
  const out = [];
  page.on('request', (r) => {
    if (!['PUT', 'PATCH'].includes(r.method()) || !new URL(r.url()).pathname.startsWith('/api/')) return;
    out.push([r.method(), new URL(r.url()).pathname, r.postDataJSON()]);
  });
  return out;
}
