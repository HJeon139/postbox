// A Markdown image or video that can’t load says so in its place, as an image block does (#180, #218, #2219), wherever
// Markdown is drawn: in a message, a block or a review. Imported once, for these listeners, by blocks.mjs.

import { h, icon } from './dom.mjs';

// Neither an image’s error nor a video’s events bubble, so these listen as they’re captured.
addEventListener(
  'error',
  (e) => {
    const el = e.target;
    if (el instanceof HTMLImageElement && el.classList.contains('md-img')) void imageFailed(el);
    if (el instanceof HTMLVideoElement && el.classList.contains('md-video')) void videoFailed(el);
  },
  true,
);
addEventListener(
  'loadedmetadata',
  (e) => {
    const video = e.target;
    if (!(video instanceof HTMLVideoElement) || !video.classList.contains('md-video')) return;
    video.dataset.began = '';
    // Chromium plays the sound of a video it can’t draw over a black picture, with no error; a file may hold only sound.
    const box = /** @type {HTMLElement} */ (video.closest('.md-player'));
    if (!video.videoWidth && !box.querySelector('.md-over'))
      box.append(h('span.md-over', said('This browser can’t show a picture for ', named(video), '. ', downloadOf(video))));
  },
  true,
);

/**
 * Whether the route has a review’s file, asked once it failed to load, since a browser gives the same error for a file
 * that’s gone as for one it can’t read: 'gone', 'there', or 'unanswered'. @param {string} url
 */
async function lookedFor(url) {
  const r = await fetch(url, { headers: { range: 'bytes=0-0' }, cache: 'no-store' }).catch(() => null);
  if (r?.ok) return 'there';
  return r?.status === 404 ? 'gone' : 'unanswered';
}

const GONE = 'Postbox no longer has the file. Ask its author to show it again.';
/** A video’s name in what’s said of it, in an element of its own: a revision can reword it (md-video.mjs). @param {HTMLVideoElement} video */
const named = (video) => h('span.md-name', `“${video.getAttribute('aria-label')}”`);

/** What a place says in a file’s stead. @param {(string | HTMLElement)[]} words */
const said = (...words) => h('span.err.img-failed', icon('warn'), h('span', words));

/** Puts words where a file was, with its focus if it had it, or the next key would go nowhere. @param {HTMLElement} place @param {HTMLElement} words @param {(words: HTMLElement) => void} put */
function putWords(place, words, put) {
  const focused = place.contains(document.activeElement);
  put(words);
  if (!focused) return;
  words.tabIndex = -1;
  words.focus({ preventScroll: true });
}

/** @param {HTMLVideoElement} video */
const downloadOf = (video) => h('a', { href: video.dataset.src, download: video.dataset.name }, `Download ${video.dataset.name}`);

/** @param {HTMLImageElement} img */
async function imageFailed(img) {
  const ours = img.getAttribute('src')?.startsWith('/api/threads/');
  const gone = ours && (await lookedFor(img.src)) === 'gone';
  const other = img.alt ? `This image couldn’t load. It shows: ${img.alt}` : 'This image couldn’t load.';
  const place = img.closest('.md-still') ?? img;
  const words = said(gone ? `${img.alt ? `“${img.alt}”` : 'This picture'} can’t be shown: ${GONE}` : other);
  putWords(/** @type {HTMLElement} */ (place), words, (w) => place.replaceWith(w));
}

/**
 * A video that failed: tried once more when its file is there and nothing of it had come, since a connection that fails
 * for a moment gives the same error. Later, a second try would start again from 0:00 without a word. Its words go in its
 * box, which keeps its size, so nothing on the page moves. @param {HTMLVideoElement} video
 */
async function videoFailed(video) {
  const found = await lookedFor(video.src);
  const box = /** @type {HTMLElement | null} */ (video.closest('.md-player'));
  if (!box) return;
  const began = video.dataset.began !== undefined;
  if (found === 'there' && !began && video.dataset.again === undefined) {
    video.dataset.again = '';
    return video.load();
  }
  const cant = began ? 'This browser can’t play the rest of ' : 'This browser can’t play ';
  const words = {
    there: () => said(cant, named(video), '. ', downloadOf(video)),
    gone: () => said(named(video), ` can’t be shown: ${GONE}`),
    unanswered: () => said(named(video), ' didn’t load. Check that Postbox is running, then reload the page.'),
  }[found]();
  // Drawn again, the block asks anew for one that may be back (md-video.mjs).
  if (found !== 'there') box.dataset.gone = '';
  putWords(box, words, (w) => box.replaceChildren(w));
}
