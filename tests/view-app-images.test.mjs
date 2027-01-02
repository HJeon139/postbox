// view_app’s answer on a backend that sees a tool’s images (designs/architecture/view-app.md, “What the agent gets”):
// the picture itself, and the path of its copy. view-app.test.mjs has the rest.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../server/adapters/agy-capabilities.mjs';
import { CODEX_CAPABILITIES } from '../server/adapters/codex.mjs';
import { KIRO_CAPABILITIES } from '../server/adapters/kiro-cli.mjs';
import { keepAnswer } from '../server/view-app/consent.mjs';
import { ViewApp } from '../server/view-app/view-app.mjs';
import { attachViewApp, viewOf } from '../server/view-app/view-of.mjs';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';
import { tempDir } from './temp-dirs.mjs';

test('view_app’s answer gives Antigravity and Kiro the picture and its path, and Codex, which would print an image as text, the path alone', async () => {
  const shot = png(30, 20);
  const browser = { status: () => 'ready', capture: async () => shot, close: async () => {} };
  for (const capabilities of [CODEX_CAPABILITIES, AGY_CAPABILITIES, KIRO_CAPABILITIES]) {
    const f = await room(undefined, capabilities);
    attachViewApp(f.rt, new ViewApp({ dataDir: tempDir('pb-view-'), origin: () => 'http://127.0.0.1:1', browser: /** @type {any} */ (browser) }));
    keepAnswer(viewOf(f.rt).dir, 'allowed');
    const { appId } = f.rt.toolsFor(f.sa.id).show_app({ title: 'Prices', code: '<p>Orders fall as price rises.</p>' });
    const answer = await f.during('alpha', async (/** @type {any} */ c) => {
      const r = await f.mcp(c, f.sa, 'view_app', { appId });
      c.text('Looked.');
      return r;
    });
    const { content } = answer.result;
    assert.match(content[0].text, /Saved as .*\.postbox\/view\/app_[\w-]+-v1\.png/);
    assert.equal(/Open that file with view_image/.test(content[0].text), capabilities === CODEX_CAPABILITIES);
    const image = { type: 'image', data: shot.toString('base64'), mimeType: 'image/png' };
    assert.deepEqual(content.slice(1), capabilities === CODEX_CAPABILITIES ? [] : [image]);
  }
});
