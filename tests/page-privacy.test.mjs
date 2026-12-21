// The watch on a page while it’s recorded (#2569, tools/page-privacy.mjs), with a stand-in for Playwright’s page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nothingPrivate, watchPage } from '../tools/page-privacy.mjs';

const email = ['someone', 'corp.dev'].join('@');
/** A page whose frames say what `texts` holds now. @param {{ now: (string | Error)[] }} texts */
const pageOf = (texts) => ({
  frames: () => texts.now.map((t) => ({ evaluate: async () => (t instanceof Error ? Promise.reject(t) : t) })),
});
const tick = () => new Promise((done) => setTimeout(done, 30));

test('#2569: a page with nothing private on it passes', async () => {
  const watch = watchPage(pageOf({ now: ['Hello from @builder', 'an app'] }), { every: 5 });
  await tick();
  await watch.stop();
});

test('#2569: something private that shows for a moment, in any frame, fails the recording, and isn’t repeated', async () => {
  const texts = { now: ['Hello', 'an app'] };
  const watch = watchPage(pageOf(texts), { every: 5 });
  texts.now = ['Hello', `mail ${email}`];
  await tick();
  texts.now = ['Hello', 'an app'];
  await assert.rejects(watch.stop(), (/** @type {Error} */ e) => /email/.test(e.message) && !e.message.includes(email));
});

test('#2569: what shows only at the end is seen too', async () => {
  const texts = { now: ['Hello'] };
  const watch = watchPage(pageOf(texts), { every: 60_000 });
  texts.now = [email];
  await assert.rejects(watch.stop(), /email/);
});

test('#2569: a frame that is loading doesn’t stop the watch, but a page never read fails it', async () => {
  const gone = new Error('Execution context was destroyed');
  const some = watchPage(pageOf({ now: [gone, 'fine'] }), { every: 5 });
  await tick();
  await some.stop();
  const none = watchPage(pageOf({ now: [gone] }), { every: 5 });
  await tick();
  await assert.rejects(none.stop(), /couldn’t be read/);
});

test('#2569: a single look names the kind and the frame, never the value, and lets the fixture person through', async () => {
  await nothingPrivate(pageOf({ now: ['Robin Example, robin@example.com', 'an app'] }));
  await assert.rejects(nothingPrivate(pageOf({ now: ['Hello', email] })), (/** @type {Error} */ e) => {
    return /email in an app’s frame/.test(e.message) && !e.message.includes(email);
  });
  await assert.rejects(nothingPrivate(pageOf({ now: [new Error('gone')] })), /couldn’t be read/);
});

test('#2569: a name passed in is private too, in any case, as a word of its own, and never repeated', async () => {
  const opts = { names: ['Ada Example', 'ada', 'ada-laptop.local', ''] };
  await nothingPrivate(pageOf({ now: ['Canada adapts'] }), opts);
  for (const text of ['Thanks, ADA!', 'by Ada Example', 'on ada-laptop.local'])
    await assert.rejects(nothingPrivate(pageOf({ now: [text] }), opts), (/** @type {Error} */ e) => {
      return /a private name in the page/.test(e.message) && !/ada/i.test(e.message);
    });
  await assert.rejects(watchPage(pageOf({ now: ['Hi', 'ada'] }), opts).stop(), /a private name in an app’s frame/);
});
