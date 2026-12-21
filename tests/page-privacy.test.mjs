// The watch on a page while it’s recorded (#2569, tools/page-privacy.mjs), with a stand-in for Playwright’s page.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { nothingPrivate, ownNames, watchPage, whileWatched } from '../tools/page-privacy.mjs';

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

test('#2569: a frame that is loading doesn’t stop the watch, but one it can’t read as it stops fails it', async () => {
  const gone = new Error('Execution context was destroyed');
  const texts = { now: /** @type {(string | Error)[]} */ ([gone, 'fine']) };
  const some = watchPage(pageOf(texts), { every: 5 });
  await tick();
  texts.now = ['loaded', 'fine'];
  await some.stop();
  const closed = watchPage(pageOf(texts), { every: 5 });
  await tick();
  texts.now = ['loaded', gone];
  await assert.rejects(closed.stop(), /couldn’t be read/);
  const none = watchPage(pageOf({ now: [gone] }), { every: 5 });
  await tick();
  await assert.rejects(none.stop(), /couldn’t be read/);
});

test('#2569: a single look names the kind and the frame, never the value, and lets the fixture person through', async () => {
  await nothingPrivate(pageOf({ now: ['Robin Example, robin@example.com', 'an app'] }));
  await assert.rejects(nothingPrivate(pageOf({ now: ['Hello', email] })), (/** @type {Error} */ e) => {
    return /email in an app’s frame/.test(e.message) && !e.message.includes(email);
  });
  for (const now of [[], [new Error('gone')], ['fine', new Error('gone')], ['fine', /** @type {any} */ (7)]])
    await assert.rejects(nothingPrivate(pageOf({ now })), /couldn’t be read/);
});

test('#2569: a frame that never answers counts as unread, so neither check waits on it forever', { timeout: 5000 }, async () => {
  const stuck = { frames: () => [{ evaluate: async () => 'fine' }, { evaluate: () => new Promise(() => {}) }] };
  await assert.rejects(nothingPrivate(stuck, { wait: 20 }), /couldn’t be read/);
  await assert.rejects(watchPage(stuck, { every: 5, wait: 20 }).stop(), /couldn’t be read/);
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

test('#2569: a frame’s text is its title, its words, and what its fields hold or suggest', async () => {
  // The function runs in a page, so it gets a stand-in for one here.
  const fields = [{ value: 'typed', placeholder: 'suggested' }];
  const document = { title: 'the title', body: { innerText: 'the words' }, querySelectorAll: () => fields };
  const shown = (/** @type {string} */ private_) => ({
    frames: () => [{ evaluate: async (/** @type {() => string} */ read) => runInNewContext(`(${read})()`, { document }).replace(private_, email) }],
  });
  await nothingPrivate(shown('nothing here'));
  for (const text of ['the title', 'the words', 'typed', 'suggested']) await assert.rejects(nothingPrivate(shown(text)), /email in the page/, text);
});

test('#2569: a shot fails when something private shows while it runs, and its own error comes first', async () => {
  const texts = { now: ['Hello'] };
  await whileWatched(pageOf(texts), tick, { every: 5 });
  const shows = async () => {
    texts.now = [email];
    await tick();
    texts.now = ['Hello'];
  };
  await assert.rejects(whileWatched(pageOf(texts), shows, { every: 5 }), /email/);
  const breaks = async () => {
    await shows();
    throw new Error('no button on screen');
  };
  await assert.rejects(whileWatched(pageOf(texts), breaks, { every: 5 }), /no button on screen/);
});

test('#2569: whoever runs the tool is among the names that mustn’t show, but no name short enough to be a word', async () => {
  const names = ownNames({ login: 'robinex', git: 'Robin Example\n', computer: 'Mac.local' });
  assert.deepEqual(names, ['robinex', 'Robin Example']);
  assert.deepEqual(ownNames({ login: 'robinex', git: '', computer: 'robin-laptop.lan' }), ['robinex', 'robin-laptop']);
  await assert.rejects(nothingPrivate(pageOf({ now: ['drwx robinex staff'] }), { names }), /private name/);
  await nothingPrivate(pageOf({ now: ['Works on a Mac'] }), { names });
});
