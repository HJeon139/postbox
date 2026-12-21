// Keeps private strings out of the pictures a tool publishes (#2569): a token, an email, a home path, or anything else
// tools/privacy-check.mjs finds on a page. A picture can’t be searched once it’s committed, so the page’s text is read
// while it’s on screen, in every frame, an app’s sandboxed one included. Both throw, naming the kind and the frame, and
// never the string. Save a picture only after they pass.
//
//   await nothingPrivate(page);        // the page as it is now: a still, or a shot’s start and end
//   const watch = watchPage(page);     // all the time a page is filmed
//   await watch.stop();
//
// The watch reads the page every quarter second, and once more as it stops, so something shown for less than that can
// be missed. Neither reads what a picture or a canvas on the page draws.

import { checkContentPrivacy } from './privacy-check.mjs';

/** How often a watched page is read, in milliseconds. */
const EVERY_MS = 250;

/**
 * What a frame shows as text: its title, its words, and what its fields hold. Runs in the page. innerText and not
 * textContent, which has a script’s source in it and runs two blocks’ words together.
 */
const readFrame = () => {
  const fields = [...document.querySelectorAll('input, textarea')].map((f) => /** @type {HTMLInputElement} */ (f).value);
  // biome-ignore lint/performance/useDomNodeTextContent: only what’s shown counts, with its line breaks
  return [document.title, document.body?.innerText ?? '', ...fields].join('\n');
};

/** @typedef {{ frames: () => { evaluate: (fn: () => string) => Promise<string> }[] }} Page  Playwright’s page */

/**
 * Reads every frame of a page once: how many could be read, and what’s private in them, as “token in the page” or
 * “email in an app’s frame”. A frame that’s loading or has gone can’t be read.
 * @param {Page} page
 */
async function look(page) {
  const texts = await Promise.all(page.frames().map((frame) => frame.evaluate(readFrame).catch(() => null)));
  const found = texts.flatMap((text, i) =>
    checkContentPrivacy(text ?? '').map((line) => `${line.replace(/ at line \d+$/, '')} in ${i === 0 ? 'the page' : 'an app’s frame'}`),
  );
  return { read: texts.filter((text) => text !== null).length, found };
}

/** @param {number} read @param {Iterable<string>} found */
function mustBeClean(read, found) {
  if (!read) throw new Error('The page couldn’t be read, so nothing says it’s safe to publish. Save no picture of it.');
  const kinds = [...new Set(found)];
  if (kinds.length) throw new Error(`The page showed something private: ${kinds.join(', ')}. Save no picture of it.`);
}

/** Throws if anything private is on the page now. @param {Page} page */
export async function nothingPrivate(page) {
  const { read, found } = await look(page);
  mustBeClean(read, found);
}

/** Reads a page again and again until stop(), which throws if anything private ever showed. @param {Page} page @param {{ every?: number }} [opts] */
export function watchPage(page, { every = EVERY_MS } = {}) {
  /** @type {Set<string>} */
  const kinds = new Set();
  let reads = 0;
  let going = true;
  /** @type {() => void} */
  let wake = () => {};
  const once = async () => {
    const { read, found } = await look(page);
    reads += read;
    for (const kind of found) kinds.add(kind);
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
      await once();
      mustBeClean(reads, kinds);
    },
  };
}
