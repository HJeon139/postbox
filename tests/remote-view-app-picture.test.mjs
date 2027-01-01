// view_app’s picture crosses to an agent on a host (#2896): in the reply’s images, as a review’s pictures do, to a call
// whose daemon and shim take them; and the host’s broker says how to take it again when its answer is given again.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayNote } from '../server/remote/host/broker-pictures.mjs';
import { onTool } from '../server/remote/turns-tools.mjs';
import { keepAnswer } from '../server/view-app/consent.mjs';
import { ViewApp } from '../server/view-app/view-app.mjs';
import { attachViewApp, viewOf } from '../server/view-app/view-of.mjs';
import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { validateMessage } from '../shared/remote-protocol.mjs';
import { png } from './png.mjs';
import { connectShim, makeBroker, makeHome, until } from './remote-broker-fixtures.mjs';
import { room } from './review-pictures-room.mjs';
import { tempDir } from './temp-dirs.mjs';

/**
 * A room whose alpha shows the app “lab”, with a browser that takes this picture; step gets a call of view_app by beta,
 * an agent on a host, and its reply as Postbox sends it. @param {() => Promise<Buffer>} capture
 * @param {(view: (images?: boolean, id?: string) => Promise<any>) => Promise<void>} step @param {any} [caps]  the backend’s
 */
async function onHost(capture, step, caps = { images: true }) {
  const f = await room(undefined, caps);
  const browser = { status: () => 'ready', capture, installing: null, close: async () => {} };
  attachViewApp(f.rt, new ViewApp({ dataDir: tempDir('pb-view-'), origin: () => 'http://127.0.0.1:1', browser: /** @type {any} */ (browser) }));
  keepAnswer(viewOf(f.rt).dir, 'allowed');
  const { appId } = f.rt.toolsFor(f.sa.id).show_app({ id: 'lab', title: 'Lab', code: '<p>one</p>' });
  const personaOf = f.rt.personas.forSession.bind(f.rt.personas);
  await f.during('beta', async () => {
    /** @type {any[]} */
    const replies = [];
    f.rt.personas.forSession = (/** @type {any} */ se) => ({ ...personaOf(se), remote: { hostId: 'h1' } });
    const rts = {
      rt: f.rt,
      needed: new Map([['h1', { link: { send: (/** @type {any} */ m) => replies.push(m) > 0 } }]]),
      applying: new Set(),
      byTurn: new Map([['ht_1', { sessionId: f.sb.id, rt: { ...f.rt.turns.get(f.sb.id), remote: { hostId: 'h1' } } }]]),
    };
    // The host turn on record, which a reply is kept with for its repeat.
    f.rt.sessions.update(f.sb.id, () => ({ remoteTurn: { id: 'ht_1', hostId: 'h1' } }));
    let n = 0;
    await step(async (images, id) => {
      await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht_1', id: id ?? `c${++n}`, name: 'view_app', args: { appId }, ...(images ? { images } : {}) });
      return replies.at(-1);
    }).finally(() => {
      f.rt.personas.forSession = personaOf;
    });
  });
}

test('#2896 view_app’s reply to a host carries its picture, only for a call that takes one', async () => {
  const picture = png(40, 30);
  await onHost(
    async () => picture,
    async (view) => {
      const reply = await view(true);
      assert.equal(reply.ok, true, reply.text);
      assert.deepEqual(reply.images, [{ name: 'lab.png', mimeType: 'image/png', data: picture.toString('base64') }]);
      assert.doesNotMatch(reply.text, /Saved as/, 'its folder isn’t on this computer');
      const checked = validateMessage('postbox-to-daemon', reply);
      assert.ok(checked.ok, checked.ok ? '' : checked.error);
      const plain = await view();
      assert.equal(plain.images, undefined);
      assert.match(plain.text, /can’t send you a picture: Postbox on your host.*Browser check/s);
    },
  );
});

test('#2896 a view_app call sent again after a dropped link says its picture went only the first time', async () => {
  await onHost(
    async () => png(40, 30),
    async (view) => {
      assert.equal((await view(true, 'same')).images.length, 1);
      const again = await view(true, 'same');
      assert.equal(again.ok, true);
      assert.equal(again.images, undefined);
      assert.match(again.text, /lab v1.*given again without its picture \(lab\.png\).*view_app \{ appId: "lab" \} takes it again/s);
    },
  );
});

test('#2896 a backend that sees no image in a tool’s answer is told that’s why, not its host', async () => {
  const step = async (/** @type {any} */ view) => {
    const reply = await view(true);
    assert.equal(reply.images, undefined);
    assert.match(reply.text, /your backend doesn’t see images in a tool’s answer.*Browser check/s);
  };
  await onHost(async () => png(40, 30), step, { promptImages: 'paths' });
});

test('#2896 a picture that can’t be taken, or is too large to carry, still gives a host’s agent the app’s check', async () => {
  const captures = [() => Promise.reject(new Error('The page didn’t load.')), async () => Buffer.alloc(REVIEW_PICTURES.bytes + 1)];
  for (const capture of captures)
    await onHost(capture, async (view) => {
      const reply = await view(true);
      assert.equal(reply.ok, false);
      assert.equal(reply.images, undefined);
      assert.match(reply.text, /Browser check: /);
    });
});

test('#2896 a view_app answer given again by the broker says which call takes the picture again', async () => {
  const h = makeHome();
  try {
    h.turn('t1');
    const k = makeBroker(h, { driverImages: () => true });
    const s = connectShim(k.b, 't1');
    await s.next('welcome');
    s.send('features', { images: true });
    s.send('call', { id: 'c1', name: 'view_app', args: { appId: 'lab' } });
    await until(() => k.sent.length, 'the tool');
    assert.equal(k.sent[0].images, true);
    const images = [{ name: 'lab.png', mimeType: 'image/png', data: png(4, 3).toString('base64') }];
    await k.post('reply', { turn: 't1', id: 'c1', ok: true, text: 'lab v1.', images });
    assert.deepEqual((await s.next('result', (m) => m.id === 'c1')).images, images);
    const again = connectShim(k.b, 't1');
    await again.next('welcome');
    const r = await again.call('c1', 'view_app', { appId: 'lab' });
    assert.equal(r.images, undefined);
    assert.match(r.text, /view_app \{ appId: "lab" \} takes it again/);
  } finally {
    await h.done();
  }
  assert.match(replayNote(['lab.png'], 'lab', { again: false, app: true }), /doesn’t carry pictures/);
});
