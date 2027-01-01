// A temporary agent’s record of whose it is (`child`, server/children.mjs) is Postbox’s alone to write: it decides whose
// reviews the agent may update as their author (#2417, designs/architecture/child-sessions.md, “Its parent’s reviews”).
// Making an agent from the page (POST /api/personas) keeps none of it.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fakeRequest, NAVIGATION } from './fake-http.mjs';
import { tempDir } from './temp-dirs.mjs';

process.env.POSTBOX_BACKENDS = 'mock';
const { start } = await import('../server/index.mjs');

const PORT = 4445;
let app;
const call = (r) => fakeRequest(app.handle, { host: `127.0.0.1:${PORT}`, ...r });
const pageCookie = async () => (await call({ path: '/', headers: NAVIGATION })).headers['set-cookie'].split(';')[0];

before(async () => {
  const dir = tempDir('pb-persona-child-route-');
  app = await start({ port: PORT, dataDir: dir, fresh: true, demo: true, quiet: true, claudeHome: dir, listen: false });
});
after(() => app.close());

test('an agent made from the page isn’t a temporary agent, whatever its body says', async () => {
  const cookie = await pageCookie();
  const [parent] = Object.values(app.store.state.personas);
  const child = { by: 'se_someone', parent: parent.id, level: 1 };
  const made = await call({ method: 'POST', path: '/api/personas', body: { handle: 'claimer', child }, cookie });
  assert.equal(made.status, 201, made.text);
  assert.equal(made.json.child, undefined);
  assert.equal(app.store.state.personas[made.json.id].child, undefined, 'nothing of it is stored');
});
