// `--measure-key-frame <report.md>` in a run (tools/uat-run.mjs; #508, PF-1): once the big room is seeded and open,
// the runner measures its key-to-frame times on the run’s own page, as tools/bench-key-frame.mjs does at one size,
// writes the report there, and records it in facts.probes.keyFrame for the key-frame-measured trigger
// (tools/uat/triggers-measure.mjs). A smoke check that the tool runs on a run’s room, not PF-1’s measurement: that is
// the bench’s, at 1×, 4× and 10×. tools/uat-run.mjs declares the option.

import { writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clearDraft, commitOf, conditionsOf, EVENT_THRESHOLD, machineOf, measureKeys } from '../key-frame-measure.mjs';
import { formatReport, shownPath } from '../key-frame-report.mjs';
import { summarize } from '../key-frame-stats.mjs';
import { openBigRoom } from './big-room.mjs';
import { openMidRoom } from './mid-room.mjs';

const INPUTS = { keys: 40, warmup: 10, runs: 1, intervalMs: 50 };
/** The big room’s size, as tools/uat/big-room.mjs seeds it by default: 1×. */
const ITEMS = 1000;

/**
 * Where the run writes its key-to-frame report: the path --measure-key-frame names, else the run’s folder when the
 * scenario says `- measure-key-frame: on`, else nowhere, and the run doesn’t measure.
 * @param {Record<string, any>} opt  @param {{ measureKeyFrame?: boolean }} scenario  @param {string} dir
 */
export function keyFrameOut(opt, scenario, dir) {
  if (opt['measure-key-frame']) return opt['measure-key-frame'];
  if (scenario.measureKeyFrame) return join(dir, 'key-frame-report.md');
  return null;
}

/**
 * `- seed: big-room`: seeds and opens the run’s room (tools/uat/big-room.mjs), and with a report to write (keyFrameOut())
 * measures it there. Returns the room’s note for the tester’s summary.
 * @param {Parameters<typeof openBigRoom>[0] & { out: string|null, facts: { probes: { keyFrame: any[] } } }} o
 */
export async function openRunRoom({ out, facts, ...room }) {
  const note = await openBigRoom({ ...room, count: ITEMS });
  if (out) {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    await measureRunRoom({ page: room.page, root, threadId: room.threadId, items: ITEMS, out, probes: facts.probes, log: room.log });
  }
  return note;
}

/**
 * What a scenario adds to its summary once its conversation is open: for `- seed: big-room`, the seeded room’s note,
 * after the room is measured when --measure-key-frame asks; for `- seed: mid-room`, that room’s; for any other scenario, nothing.
 * @param {{ seed?: string }} scenario
 * @param {{ opt: Record<string, unknown>, dir: string } & Record<string, any>} room  what openRunRoom() takes, less out
 */
export async function seededNote(scenario, { opt, dir, ...room }) {
  if (scenario.seed === 'mid-room') return `\n\n${await openMidRoom({ ...room, scenario })}`;
  if (scenario.seed !== 'big-room') return '';
  return `\n\n${await openRunRoom({ ...room, scenario, out: keyFrameOut(opt, scenario, dir) })}`;
}

/**
 * The record of a finished measurement, for the key-frame-measured trigger: its keys, and how many had no Event
 * Timing entry, which decides whether it measured anything.
 * @param {{ threadId: string, items: number, report: string, at: number }} where
 * @param {{ eventTiming: number[], below: number }} r  what measureKeys() returned
 */
export function measuredProbe({ threadId, items, report, at }, r) {
  return { threadId, items, keys: r.eventTiming.length, below: r.below, report, at };
}

/**
 * Measures the open room and writes the report to out, then records the measurement. One that fails is recorded
 * with no report, so the trigger stays silent, and the run goes on: the tester still has the room to test.
 * @param {{ page: import('../key-frame-measure.mjs').Page, root: string, threadId: string, items: number, out: string,
 *   probes: { keyFrame: any[] }, log: (line: string) => void }} o
 */
export async function measureRunRoom({ page, root, threadId, items, out, probes, log }) {
  const shown = shownPath(out, root);
  try {
    const loadAtStart = loadavg()[0];
    const r = await measureKeys(page, INPUTS);
    const report = formatReport({
      command: `node tools/uat-run.mjs --measure-key-frame ${shown}`,
      commit: commitOf(root),
      date: new Date().toISOString(),
      machine: await machineOf(page),
      conditions: await conditionsOf(page, loadAtStart),
      inputs: { sizes: [items], ...INPUTS },
      results: [{ items, eventTiming: summarize(r.eventTiming), nextFrame: summarize(r.nextFrame), below: r.below }],
      threshold: EVENT_THRESHOLD,
    });
    await writeFile(resolve(out), report);
    probes.keyFrame.push(measuredProbe({ threadId, items, report: shown, at: Date.now() }, r));
    log(`Measured ${r.eventTiming.length} keys in the big room; wrote ${shown}.`);
  } catch (e) {
    probes.keyFrame.push({ threadId, items, keys: 0, report: null, at: Date.now(), error: String(e?.message ?? e) });
    log(`Couldn’t measure the big room’s key-to-frame times: ${e?.message ?? e}`);
  } finally {
    // The tester arrives at an empty composer, not at the keys the measurement typed, even when it stopped partway.
    await page.evaluate(`(${clearDraft})()`).catch((e) => log(`Couldn’t empty the composer after measuring: ${e?.message ?? e}`));
  }
}
