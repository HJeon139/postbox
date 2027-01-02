// view_app when its browser won’t start, or the picture can’t be saved (#732): the agent hears what failed in Postbox’s
// words, never the browser’s command line or Node’s message, which name places on this computer.

import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { keepAnswer } from '../server/view-app/consent.mjs';
import { ViewApp, viewApp } from '../server/view-app/view-app.mjs';
import { attachViewApp } from '../server/view-app/view-of.mjs';
import * as arrange from './arrange.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const asRoot = process.getuid?.() === 0; // root writes in a read-only folder

/** A Runtime with one app shown, whose view_app browser captures with `capture`. */
function setup(t, capture) {
  const dir = mkdtempSync(join(tmpdir(), 'pb-view-app-words-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(null);
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({ name: 'mock', deliver: async () => {} }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: dir });
  const a = rt.createPersona({ handle: 'researcher' });
  const th = rt.createThread({ projectId: 'p1', title: 'Prices', personaIds: [a.id] });
  const se = arrange.sessionsIn(rt, th.id)[0];
  const shown = rt.toolsFor(se.id).show_app({ title: 'Price', code: '<p>Orders fall as price rises.</p>' });
  const browser = { status: () => 'ready', installing: null, install: async () => ({ ok: true }), capture, close: async () => {} };
  const view = attachViewApp(rt, new ViewApp({ dataDir: dir, origin: () => 'http://127.0.0.1:1', browser: /** @type {any} */ (browser) }));
  keepAnswer(view.dir, 'allowed');
  const call = (files = false) => viewApp(rt, se.id, { appId: shown.appId }, { threadId: () => th.id, endSegment() {}, images: false, files });
  return { dir, call };
}

test('#732: a browser that won’t start is said in Postbox’s words, not with its command line', async (t) => {
  // Playwright’s own text for a headless shell that can’t run, recorded from a real launch of a file that isn’t executable.
  const exe = join(tmpdir(), 'pb-shell', 'chrome-headless-shell'); // a place of this computer’s, as the real one was
  const launch = new Error(
    `browserType.launch: Failed to launch: Error: spawn ${exe} EACCES\nCall log:\n  - <launching> ${exe} --disable-field-trial-config --headless --site-per-process`,
  );
  const s = setup(t, async () => {
    throw launch;
  });
  const r = await s.call();
  assert.equal(r.ok, false);
  assert.ok(!r.message.includes(exe), `no command line: ${r.message}`);
  assert.match(r.message, /^Postbox couldn’t render app_[\w-]+: its browser failed, and the server’s log has why\. The pre-display check still stands\.$/);
});

test('#732: a picture that can’t be saved in the agent’s folder is said by its code, and the image still comes back', { skip: asRoot }, async (t) => {
  const s = setup(t, async () => PNG);
  const own = join(s.dir, '.postbox');
  mkdirSync(own);
  chmodSync(own, 0o500);
  const r = await s.call(true).finally(() => chmodSync(own, 0o700));
  assert.equal(r.ok, true, r.message);
  assert.ok(!r.message.includes(s.dir), `no path of this computer: ${r.message}`);
  assert.match(r.message, / Postbox couldn’t save it in your folder: EACCES\. /);
  assert.deepEqual(r.image, { data: PNG.toString('base64'), mimeType: 'image/png' }, 'the picture comes back instead');
});
