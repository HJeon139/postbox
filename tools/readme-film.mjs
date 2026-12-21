// The camera of the README’s GIFs (tools/readme-gif.mjs): it films a page at its full size with Chromium’s screencast,
// whose frames are lossless, keeps only the parts a scene asks for, each with its caption, and makes a GIF of them with
// ffmpeg. The caption is in a band below the page, never over it, and a bar along the bottom shows how far the GIF is.

import { spawnSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ownNames, whileWatched } from './page-privacy.mjs';

const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';
/** What every GIF is made at: the page’s size, 25 frames a second, and the band below it. */
export const FILM = { width: 1920, height: 1080, fps: 25, band: 90, bar: 6, colors: 200 };

/** Runs ffmpeg with these arguments, and throws with its last lines when it fails. @param {string[]} args */
function ffmpeg(args) {
  const r = spawnSync(FFMPEG, ['-y', '-loglevel', 'error', ...args], { encoding: 'utf8' });
  if (r.error) throw new Error(`ffmpeg didn’t run (${r.error.message}). Install it, or name it with FFMPEG.`);
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr.trim().split('\n').slice(-3).join(' ')}`);
}

/** The band with a caption, as a picture, drawn by the browser so it has Postbox’s own type. @param {import('playwright').Browser} browser @param {string} text @param {string} path */
async function drawBand(browser, text, path) {
  const page = await browser.newPage({ viewport: { width: FILM.width, height: FILM.band } });
  await page.setContent(
    '<body style="margin:0;height:100vh;display:grid;place-items:center;background:#1f1a14;color:#fffdf8;font:600 36px Inter,system-ui,sans-serif"><p></p></body>',
  );
  await page.locator('p').evaluate((p, t) => p.replaceChildren(t), text);
  await page.screenshot({ path });
  await page.close();
}

/**
 * Starts filming a page. keep(caption, fn) keeps what the page shows while fn runs; several in a row are cut together.
 * It throws if anything private showed meanwhile (page-privacy.mjs), so no GIF is written of it.
 * finish(gif) stops the camera and writes the GIF of what was kept, and returns its length in seconds.
 * @param {import('playwright').Page} page @param {string} dir  a folder of its own, for its frames
 */
export async function film(page, dir) {
  await mkdir(dir, { recursive: true });
  const names = ownNames();
  const cdp = await page.context().newCDPSession(page);
  /** @type {{ at: number, file: string }[]} */
  const frames = [];
  /** @type {Promise<void>[]} */
  const writes = [];
  /** @type {{ from: number, to: number, caption: string }[]} */
  const kept = [];
  cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    const file = join(dir, `${String(frames.length).padStart(5, '0')}.png`);
    frames.push({ at: Date.now(), file });
    const write = writeFile(file, Buffer.from(data, 'base64'));
    write.catch(() => {}); // finish() reports it; a scene that failed first keeps its own error
    writes.push(write);
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {}); // the page may have closed
  });
  await cdp.send('Page.startScreencast', { format: 'png', maxWidth: FILM.width, maxHeight: FILM.height, everyNthFrame: 1 }); // every one: a skipped last frame would never show

  return {
    /** @param {string} caption @param {() => Promise<unknown>} fn */
    async keep(caption, fn) {
      const from = Date.now();
      await whileWatched(page, fn, { names });
      kept.push({ from, to: Date.now(), caption });
    },
    /** @param {string} gif @returns {Promise<number>} */
    async finish(gif) {
      await cdp.send('Page.stopScreencast');
      await Promise.all(writes);
      const browser = /** @type {import('playwright').Browser} */ (page.context().browser());
      for (const [i, part] of kept.entries()) await cutPart(browser, dir, i, frames, part);
      const seconds = kept.reduce((n, { from, to }) => n + (to - from) / 1000, 0);
      await toGif(dir, kept.length, seconds, gif);
      await rm(dir, { recursive: true, force: true });
      return seconds;
    },
  };
}

/**
 * One kept part as a lossless video, its caption’s band below it.
 * @param {import('playwright').Browser} browser @param {string} dir @param {number} i @param {{ at: number, file: string }[]} frames
 * @param {{ from: number, to: number, caption: string }} part
 */
async function cutPart(browser, dir, i, frames, { from, to, caption }) {
  const [list, band] = [join(dir, `part-${i}.txt`), join(dir, `band-${i}.png`)];
  await drawBand(browser, caption, band);
  await writeFile(list, listOf(frames, from, to));
  const stacked = `[0:v]fps=${FILM.fps},scale=${FILM.width}:${FILM.height},format=rgb24[p];[p][1:v]vstack,format=rgb24`;
  const length = String((to - from) / 1000);
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-i', band, '-filter_complex', stacked, '-t', length, '-c:v', 'ffv1', join(dir, `part-${i}.mkv`)]);
}

/** The parts, one after another, as a GIF, through a palette made from those frames first. @param {string} dir @param {number} count @param {number} seconds @param {string} gif */
async function toGif(dir, count, seconds, gif) {
  const list = join(dir, 'parts.txt');
  await writeFile(list, Array.from({ length: count }, (_, i) => `file '${join(dir, `part-${i}.mkv`)}'`).join('\n'));
  const input = ['-f', 'concat', '-safe', '0', '-i', list];
  // The bar slides in from the left, so its right edge is where the GIF is.
  const bar = `color=c=0xd97a1f:s=${FILM.width}x${FILM.bar}:r=${FILM.fps}[bar];[0:v][bar]overlay=x='-w+w*t/${seconds.toFixed(3)}':y=H-h:shortest=1`;
  const palette = join(dir, 'palette.png');
  ffmpeg([...input, '-filter_complex', `${bar},palettegen=max_colors=${FILM.colors}:stats_mode=full`, palette]);
  ffmpeg([...input, '-i', palette, '-filter_complex', `${bar}[v];[v][1:v]paletteuse=dither=none:diff_mode=rectangle`, '-loop', '0', gif]);
}

/** The frames shown between two times, each for as long as it was on screen, as ffmpeg’s concat list. @param {{ at: number, file: string }[]} frames @param {number} from @param {number} to */
function listOf(frames, from, to) {
  const first = Math.max(
    0,
    frames.findLastIndex((f) => f.at <= from),
  );
  const shown = frames.slice(first).filter((f) => f.at < to);
  const lines = shown.flatMap((f, i) => {
    const until = shown[i + 1]?.at ?? to;
    return [`file '${f.file}'`, `duration ${((until - Math.max(f.at, from)) / 1000).toFixed(3)}`];
  });
  return [...lines, `file '${shown.at(-1)?.file}'`].join('\n');
}
