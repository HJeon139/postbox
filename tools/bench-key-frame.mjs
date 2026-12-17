#!/usr/bin/env node
// PF-1’s key-to-frame report (#508, designs/508/requirements.md, PF-1; designs/508/design.md, “Observability and
// calibration”): how long a key typed into the composer takes to reach the screen, in rooms the big-room seed
// generates at each size, in Chromium. The smallest size is 1×; PF-1 holds when every size’s p95 is within 10% of it.
// Run by hand, not a CI gate. Safari isn’t measured this sprint, and the report says so.
//
//   node tools/bench-key-frame.mjs --sizes 1000,4000,10000 --keys 200 --runs 3 --out designs/508/key-frame.md
//
// Each size gets a fresh Postbox on a free port and a temp data folder of its own, on mock agents, removed after,
// on Ctrl-C and SIGTERM too.
// Each run opens the room in a new document, clicks the composer, waits for the page to hold still, and types --warmup keys and then
// --keys keys, one every --interval ms (tools/key-frame-measure.mjs). The report (tools/key-frame-report.mjs) pools
// every run’s keys for each size.

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { loadavg, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { count, freePort, seedRoomFolder, THREAD } from './bench-room.mjs';
import { launch } from './browser.mjs';
import { commitOf, conditionsOf, EVENT_THRESHOLD, machineOf, measureKeys } from './key-frame-measure.mjs';
import { formatReport, shownPath } from './key-frame-report.mjs';
import { summarize } from './key-frame-stats.mjs';
import { startPostbox } from './uat/postbox.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * What a Ctrl-C or a SIGTERM must undo, as the bench goes: the page, the size’s Postbox, which stop aborts, and the
 * size being measured, whose own finally stops its Postbox and removes its data folder.
 * @type {{ page: any, size: Promise<any> | null, stop: AbortController, stopping: boolean }}
 */
const live = { page: null, size: null, stop: new AbortController(), stopping: false };
/** How long Chromium has to close on a Ctrl-C or a SIGTERM before it’s killed. */
const STOP_CLOSE_MS = 1000;

/**
 * Stops the size’s Postbox, which ends a step that waits on it, and closes Chromium, which ends one that uses the page,
 * so the size being measured fails at once and cleans up after itself. Then it waits for that, and exits as a shell
 * reports the signal: 130 for SIGINT, 143 for SIGTERM. Removing the folder here instead raced the size’s own steps,
 * which went on writing into it. Closing only Chromium left a size waiting for its Postbox to start, past 20 s (#1489).
 * @param {'SIGINT' | 'SIGTERM'} signal
 */
async function stopOn(signal) {
  if (live.stopping) return;
  live.stopping = true;
  const quietly = (p) => Promise.resolve(p).catch(() => null);
  live.stop.abort();
  // Both at once, and Chromium killed after a moment rather than its own 10 s: a Chromium a loaded runner starves can
  // take that long to close, and a Ctrl-C must still end the bench within seconds.
  await Promise.all([quietly(live.page?.close(STOP_CLOSE_MS)), quietly(live.size)]);
  process.exit(signal === 'SIGINT' ? 130 : 143);
}

/** The options, checked. @param {string[]} argv */
export function options(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      sizes: { type: 'string', default: '1000,4000,10000' },
      keys: { type: 'string', default: '200' },
      warmup: { type: 'string', default: '20' },
      runs: { type: 'string', default: '3' },
      interval: { type: 'string', default: '50' },
      window: { type: 'string', default: 'on' },
      out: { type: 'string', default: 'designs/508/key-frame-report.md' },
    },
  });
  if (values.window !== 'on' && values.window !== 'off') {
    throw new Error(`--window takes “on” or “off”, not “${values.window}”.`);
  }
  const sizes = values.sizes.split(',').map((s) => count('sizes', s.trim()));
  return {
    sizes,
    keys: count('keys', values.keys),
    warmup: count('warmup', values.warmup),
    runs: count('runs', values.runs),
    intervalMs: count('interval', values.interval),
    window: /** @type {'on' | 'off'} */ (values.window),
    out: resolve(values.out),
  };
}

/**
 * The command as the report shows it, from the options as checked: every one spelled out, and --out as shownPath()
 * shows it, never an absolute path.
 * @param {ReturnType<typeof options>} o  @param {string} root
 */
export function commandLine(o, root) {
  const args = [`--sizes ${o.sizes.join(',')}`, `--keys ${o.keys}`, `--warmup ${o.warmup}`, `--runs ${o.runs}`, `--interval ${o.intervalMs}`];
  if (o.window === 'off') args.push('--window off');
  return ['node tools/bench-key-frame.mjs', ...args, `--out ${shownPath(o.out, root)}`].join(' ');
}

/**
 * Opens url in a document of its own. Going to the same URL again changes only its hash, which keeps the document and
 * an earlier run’s listener and observer in it, so the page goes to about:blank first.
 * @param {{ goto: (url: string) => Promise<void> }} page  @param {string} url
 */
export async function openFresh(page, url) {
  await page.goto('about:blank');
  await page.goto(url);
}

/**
 * One size: a fresh Postbox with the room seeded at that count, measured runs times. Its data folder is removed
 * however it ends, a Postbox that didn’t start included. signal stops its Postbox, as it starts too. start, port and
 * tmp are for tests.
 */
export async function measureSize(page, items, o, log, { start = startPostbox, port = freePort, tmp = tmpdir(), signal } = {}) {
  const data = await mkdtemp(join(tmp, `pb-key-frame-${items}-`));
  const pooled = { eventTiming: [], nextFrame: [], below: 0 };
  let postbox = null;
  try {
    postbox = await start({ root: ROOT, port: await port(), data, env: { POSTBOX_BACKENDS: 'mock' }, log: () => {}, signal });
    await postbox.restart({
      whileDown: async () => {
        await seedRoomFolder(data, items);
      },
    });
    if (o.window === 'off') {
      await page.goto(postbox.origin);
      await page.evaluate(`localStorage.setItem('pb-window', 'off')`);
    }
    for (let run = 1; run <= o.runs; run++) {
      await openFresh(page, `${postbox.origin}/#/t/${THREAD}`);
      const r = await measureKeys(page, { keys: o.keys, warmup: o.warmup, intervalMs: o.intervalMs });
      pooled.eventTiming.push(...r.eventTiming);
      pooled.nextFrame.push(...r.nextFrame);
      pooled.below += r.below;
      log(`${items.toLocaleString('en-US')} items, run ${run} of ${o.runs}: ${r.eventTiming.length} keys.`);
    }
  } finally {
    await postbox?.kill();
    await rm(data, { recursive: true, force: true });
  }
  return { items, eventTiming: summarize(pooled.eventTiming), nextFrame: summarize(pooled.nextFrame), below: pooled.below };
}

async function main() {
  const o = options(process.argv.slice(2));
  const log = (line) => console.log(line);
  // Detached, so the bench owns Ctrl-C and SIGTERM, and Chromium stays up until stopOn() has used and closed it.
  for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) process.once(signal, () => void stopOn(signal));
  const page = await launch({ detached: true });
  live.page = page;
  try {
    await page.size(1280, 900, { theme: 'dark' });
    const loadAtStart = loadavg()[0];
    const results = [];
    for (const items of o.sizes) {
      if (live.stopping) return;
      live.size = measureSize(page, items, o, log, { signal: live.stop.signal });
      results.push(await live.size);
    }
    if (page.logs.length) log(`The page logged ${page.logs.length} errors; the first: ${page.logs[0]}`);
    const report = formatReport({
      command: commandLine(o, ROOT),
      commit: commitOf(ROOT),
      date: new Date().toISOString(),
      machine: await machineOf(page),
      conditions: await conditionsOf(page, loadAtStart),
      inputs: { sizes: o.sizes, keys: o.keys, warmup: o.warmup, runs: o.runs, intervalMs: o.intervalMs },
      results,
      threshold: EVENT_THRESHOLD,
    });
    await writeFile(o.out, report);
    log(`Wrote ${shownPath(o.out, ROOT)}.`);
  } finally {
    await page.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((e) => {
    // Stopped by a signal: what failed is what stopOn() closed under it, and it exits with the signal’s code.
    if (live.stopping) return;
    console.error(e.message);
    process.exit(1);
  });
