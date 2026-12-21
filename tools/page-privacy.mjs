// Keeps private strings out of the pictures a tool publishes (#2569): a token, an email, a home path, or anything else
// tools/privacy-check.mjs finds on a page. A picture can’t be searched once it’s committed, so the page’s text is read
// while it’s on screen, in every frame, an app’s sandboxed one included. Both throw, naming the kind and the frame, and
// never the string. Save a picture only after they pass.
//
//   await nothingPrivate(page);        // the page as it is now: a still, or a shot’s start and end
//   const watch = watchPage(page);     // all the time a page is filmed
//   await watch.stop();
//
// With real agents on the page, also pass the names no pattern knows, `{ names: [...] }`: whoever runs the tool, their
// login and their computer, which an agent can read from git, a shell or its own memory. Read them at run time.
//
// Both also throw when a frame can’t be read, or doesn’t answer in time: the watch as it stops, since a frame may be
// loading before that. The watch reads the page every quarter second, and once more as it stops, so something shown for
// less than that can be missed. Neither reads what a picture, a canvas or a shadow root on the page shows, nor knows a
// token that a style writes, shows in capitals or breaks over two lines.

import { spawnSync } from 'node:child_process';
import { hostname, userInfo } from 'node:os';
import { checkContentPrivacy } from './privacy-check.mjs';

/** How often a watched page is read, in milliseconds. */
const EVERY_MS = 250;

/** How long a frame has to answer, in milliseconds, before it counts as unread: an app may never let it. */
const WAIT_MS = 5000;

/**
 * What a frame shows as text: its title, its words, and what its fields hold or suggest. Runs in the page. innerText and not
 * textContent, which has a script’s source in it and runs two blocks’ words together.
 */
const readFrame = () => {
  const fields = [...document.querySelectorAll('input, textarea')].flatMap((f) => {
    const { value, placeholder } = /** @type {HTMLInputElement} */ (f);
    return [value, placeholder];
  });
  // biome-ignore lint/performance/useDomNodeTextContent: only what’s shown counts, with its line breaks
  return [document.title, document.body?.innerText ?? '', ...fields].join('\n');
};

/** Whether a name is in a text, as a word of its own and in any case. @param {string} text @param {string} name */
function mentions(text, name) {
  const word = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return word !== '' && new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

/** @typedef {{ names?: string[], wait?: number }} Options  names that mustn’t show, besides what privacy-check.mjs finds, and how long a frame has to answer */
/** @typedef {{ frames: () => { evaluate: (fn: () => string) => Promise<string> }[] }} Page  Playwright’s page */

/** @typedef {ReturnType<Page['frames']>[number]} Frame */

/** A frame’s text, or null when it can’t be read, such as one that’s loading or has gone, or doesn’t answer in time. @param {Frame} frame @param {number} wait @returns {Promise<string | null>} */
async function textOf(frame, wait) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const late = new Promise((/** @type {(text: null) => void} */ done) => {
    timer = setTimeout(done, wait, null);
  });
  try {
    const text = await Promise.race([frame.evaluate(readFrame), late]);
    return typeof text === 'string' ? text : null; // an app can change what its own page’s functions return
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads every frame of a page once: whether all of them could be read, and what’s private in them, as “token in the
 * page” or “email in an app’s frame”.
 * @param {Page} page @param {Options} opts
 */
async function look(page, { names = [], wait = WAIT_MS }) {
  const texts = await Promise.all(page.frames().map((frame) => textOf(frame, wait)));
  const found = texts.flatMap((text, i) => {
    const kinds = checkContentPrivacy(text ?? '').map((line) => line.replace(/ at line \d+$/, ''));
    if (names.some((name) => mentions(text ?? '', name))) kinds.push('a private name');
    return kinds.map((kind) => `${kind} in ${i === 0 ? 'the page' : 'an app’s frame'}`);
  });
  return { whole: texts.length > 0 && !texts.includes(null), found };
}

/** @param {boolean} whole @param {Iterable<string>} found */
function mustBeClean(whole, found) {
  const kinds = [...new Set(found)];
  if (kinds.length) throw new Error(`The page showed something private: ${kinds.join(', ')}. Save no picture of it.`);
  if (!whole) throw new Error('The page, or an app in it, couldn’t be read, so nothing says it’s safe to publish. Save no picture of it.');
}

/** Throws if anything private is on the page now, or a frame can’t be read. @param {Page} page @param {Options} [opts] */
export async function nothingPrivate(page, opts = {}) {
  const { whole, found } = await look(page, opts);
  mustBeClean(whole, found);
}

/** Reads a page again and again until stop(), which throws if anything private ever showed, or a frame can’t be read then. @param {Page} page @param {Options & { every?: number }} [opts] */
export function watchPage(page, { every = EVERY_MS, ...opts } = {}) {
  /** @type {Set<string>} */
  const kinds = new Set();
  let going = true;
  /** @type {() => void} */
  let wake = () => {};
  const once = async () => {
    const { whole, found } = await look(page, opts);
    for (const kind of found) kinds.add(kind);
    return whole;
  };
  const watching = (async () => {
    while (going) {
      await once();
      if (!going) return;
      await new Promise((/** @type {(v?: unknown) => void} */ done) => {
        const timer = setTimeout(done, every);
        wake = () => {
          clearTimeout(timer);
          done();
        };
      });
    }
  })();
  return {
    async stop() {
      going = false;
      wake();
      await watching;
      mustBeClean(await once(), kinds);
    },
  };
}

/**
 * Runs fn while the page is watched, then throws if anything private showed meanwhile. fn’s own error comes first.
 * @param {Page} page @param {() => Promise<unknown>} fn @param {Options & { every?: number }} [opts]
 */
export async function whileWatched(page, fn, opts) {
  const watch = watchPage(page, opts);
  try {
    await fn();
  } catch (e) {
    await watch.stop().catch(() => {});
    throw e;
  }
  await watch.stop();
}

/** The name git signs commits with here, or ''. */
const gitName = () => spawnSync('git', ['config', 'user.name'], { encoding: 'utf8' }).stdout ?? '';

/**
 * The names of whoever runs the tool, which no pattern knows: their login, their name in git, and this computer’s. Read
 * each time and kept nowhere. One of three letters or fewer, such as a computer called Mac, would match ordinary words.
 * @param {{ login: string, git: string, computer: string }} [of]  tests pass made-up ones @returns {string[]}
 */
export function ownNames({ login, git, computer } = { login: userInfo().username, git: gitName(), computer: hostname() }) {
  const names = [login, git.trim(), computer.replace(/\.local$/, '')];
  return [...new Set(names)].filter((name) => name.length > 3);
}
