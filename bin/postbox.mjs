#!/usr/bin/env node
// The postbox command (#157): starts Postbox on this computer, with the person’s data in ~/.postbox (#90). npm links it
// when Postbox is installed, `npm start` runs it in a clone, and `node server/index.mjs` hands its flags to it.

import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildInfo } from '../server/build-info.mjs';
import { finishOther, takesFinish } from '../server/finish-command.mjs';
import { finishTurns, underWay } from '../server/finish-turns.mjs';
import { dataFolder, lockData, moveData, postboxHome } from '../server/home.mjs';
import { readHosted } from '../server/hosted-settings.mjs';
import { settleAlone } from '../server/update/before-update.mjs';
import { underStarter } from '../server/update/channel.mjs';
import { offerUpdates } from '../server/update/own-updates.mjs';
import { updatesOf } from '../server/update/updates-of.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const HELP = `Usage: postbox [options]

Starts Postbox at http://127.0.0.1:<port>/. It listens on this computer only.

Options:
  --port <n>       The port to listen on (4173).
  --data <folder>  The data folder: conversations, attachments and agents’ workspaces.
                   Without it, Postbox uses $POSTBOX_HOME, else ~/.postbox.
  --fresh          Start from an empty store (keeps attachments and workspaces).
  --demo           Seed the demo’s agents and conversations, with scripted agents only.
  --finish         Ask the Postbox running on the data folder to let the turns under way end, start
                   no others, and stop. Start the new version once this command has finished.
  --within <min>   With --finish: how long to wait before stopping it anyway (30).
  --move-data      Move a clone’s data/ folder to ~/.postbox, then exit.
  --hosted <file>  Run for a team behind a load balancer that signs people in, with the settings
                   in this file. It then listens on every address and answers only the public
                   origin the file names (designs/architecture/hosted.md).
  -v, --version    Print the version.
  -h, --help       Print this help.`;

/** A signal this long after the first, in ms, is a second try: `npm start` sends one Ctrl-C as two, a few ms apart. */
const SECOND_TRY_MS = 1000;

/**
 * What Ctrl-C does: the first signal closes Postbox and exits, and every later one joins that close, since a second close
 * would exit before the first had ended the kept jobs (designs/architecture/background-processes.md, “Shutdown and
 * restart”). The first second try is told what the close waits for. A close for an update gives what it does last, which
 * any later ask to stop takes back. @param {{ close: () => Promise<void> }} app
 */
function closesOnce(app) {
  /** @type {number | null} */
  let since = null;
  let told = false;
  /** @type {(() => unknown) | null} */
  let last = null;
  return async (/** @type {unknown} */ then = null) => {
    if (since !== null) {
      last = null;
      if (told || performance.now() - since < SECOND_TRY_MS) return;
      told = true;
      console.log(
        'Postbox is still closing. It’s waiting for agents and their background jobs to stop, or for a request that’s still arriving, such as an upload. It exits by itself after that.',
      );
      return;
    }
    since = performance.now();
    if (typeof then === 'function') last = /** @type {() => unknown} */ (then); // a signal gives its name
    // A close that can’t finish (a disk that isn’t answering) says so and keeps its lock: the exit releases it.
    const code = await app.close().then(
      () => 0,
      (e) => {
        console.error(e.message);
        return 1;
      },
    );
    await last?.();
    process.exit(code);
  };
}

/** What `postbox --finish` asks of this Postbox: the turns under way end, then it closes. @param {{ rt: any }} app @param {() => unknown} bye */
function finishesFirst(app, bye) {
  return async () => {
    updatesOf(app.rt)?.stop(); // it stops for good, so an update under way starts nothing
    const at = underWay(app.rt);
    const who = at.length ? `waiting for ${at.map((h) => `@${h}`).join(', ')}` : 'no turn is under way';
    console.log(`Postbox stops once the turns under way have ended: ${who}.`);
    await finishTurns(app.rt);
    await bye();
  };
}

/** Runs `postbox --finish`, and returns its exit code. @param {string} dataDir @param {string | undefined} within  --within’s minutes */
async function finish(dataDir, within = '30') {
  const minutes = Number(within);
  if (within !== '' && Number.isFinite(minutes) && minutes >= 0) return finishOther(dataDir, { withinMs: minutes * 60_000 });
  console.error(`--within takes a number of minutes, not “${within}”.`);
  return 2;
}

/** Reads the flags, or says what’s wrong with them and exits. @param {string[]} argv */
function flagsIn(argv) {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        port: { type: 'string' },
        data: { type: 'string' },
        fresh: { type: 'boolean' },
        demo: { type: 'boolean' },
        finish: { type: 'boolean' },
        within: { type: 'string' },
        'move-data': { type: 'boolean' },
        hosted: { type: 'string' },
        started: { type: 'boolean' }, // from Postbox’s own starter (server/update/channel.mjs), so it isn’t in the help
        version: { type: 'boolean', short: 'v' },
        help: { type: 'boolean', short: 'h' },
      },
    });
    return values;
  } catch (e) {
    console.error(`${e.message}\n\n${HELP}`);
    process.exit(2);
  }
}

/** Says where a clone’s conversations are, when Postbox still keeps them in the clone. @param {string} from  dataFolder()’s */
function saysWhere(from) {
  if (from === 'clone')
    console.log(
      `This clone’s data/ folder has your conversations, so Postbox keeps using it. Postbox now keeps its data in ${postboxHome()}: to move it there, stop Postbox and run \`npm start -- --move-data\`.`,
    );
}

/**
 * Runs Postbox under a starter, which can start another build in its place (designs/architecture/live-update.md, “The
 * starter”). Every other use of the command, and \`node server/index.mjs\`, is one process.
 * @param {ReturnType<typeof flagsIn>} values
 */
async function underOwnStarter(values) {
  const { dataDir, from } = dataFolder({ data: values.data, root: ROOT });
  const { runStarter } = await import('../server/update/starter.mjs');
  const flags = [...(values.port === undefined ? [] : [`--port=${values.port}`]), ...(values.demo ? ['--demo'] : [])];
  return runStarter({ root: ROOT, dataDir, flags, fresh: values.fresh, running: () => saysWhere(from) });
}

/**
 * Reads the flags and runs: prints help or the version, moves a clone’s data when asked, or starts Postbox and stops
 * it on Ctrl-C.
 * @param {string[]} argv  the flags, without node and the script
 * @param {typeof import('../server/index.mjs').start} start  passed in: server/index.mjs runs this while it’s still loading
 */
export async function main(argv, start) {
  const values = flagsIn(argv);
  if (values.help) return console.log(HELP);
  if (values.version) return console.log(buildInfo({ root: ROOT }).version);
  if (values['move-data']) {
    try {
      const { from, to, leftover } = await moveData({ root: ROOT });
      console.log(
        `Moved ${from} to ${to}, and left a link in its place. Postbox uses ${to} from now on.\nAn agent that works in its own workspace folder, rather than a project’s, starts a new Claude Code session on its next turn, since its folder moved; its conversation in Postbox stays as it was.`,
      );
      if (leftover) console.log(`Couldn’t remove the original, now at ${leftover}. Remove it yourself once you’ve checked ${to}.`);
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    }
    return;
  }
  if (values.finish) process.exit(await finish(dataFolder({ data: values.data, root: ROOT }).dataDir, values.within));
  const port = values.port === undefined ? 4173 : Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`--port takes a port number from 1 to 65535, not “${values.port}”.`);
    process.exit(2);
  }
  let hosted = {};
  try {
    if (values.hosted !== undefined) hosted = readHosted(values.hosted);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const { dataDir, from } = dataFolder({ data: values.data, root: ROOT });
  let starter;
  try {
    if (values.started) starter = underStarter();
    process.on('exit', lockData(dataDir));
    if (starter) await starter.stillThere();
    else settleAlone(dataDir); // a starter has settled it
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  // A promise nothing awaited that rejects, such as an async timer callback’s, is logged with its stack, and Postbox
  // keeps running (#510). Node’s default exits, which stopped every conversation for one failed callback, as a persona
  // delete’s purge did in PR #496. An uncaught exception still exits, as Node advises, with its stack on stderr.
  process.on('unhandledRejection', (e) =>
    console.error(`Postbox kept running after an error nothing handled. Please report it, with this:\n${e instanceof Error ? e.stack : String(e)}`),
  );
  /** @type {import('../server/update/channel.mjs').Failed | null} */
  let failed = null;
  const ready = starter && (async () => void (failed = await starter.ready()));
  const app = await start({ port, dataDir, fresh: values.fresh, demo: values.demo, ready, ...hosted }).catch((e) => {
    // A folder a newer Postbox wrote (#683), or that can’t say this one did (#2217): what to do is the whole message, with no stack.
    if (e?.code !== 'NEWER_FORMAT' && e?.code !== 'FORMAT_NOT_RECORDED') throw e;
    console.error(e.message);
    process.exit(1);
  });
  saysWhere(from);
  const bye = closesOnce(app);
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
  if (starter) process.on('SIGHUP', bye); // a closed terminal, which the starter passes on
  starter?.lost(bye);
  if (starter) offerUpdates({ app, root: ROOT, version: buildInfo({ root: ROOT }).version, demo: values.demo, failed, startNext: starter.startNext, bye });
  await takesFinish(dataDir, finishesFirst(app, bye));
}

// Run as the command. npm links it from its bin folder, so compare real paths.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const values = flagsIn(argv);
  // A debugger attaches to the process it was given, so that one has to be Postbox itself.
  const debugged = process.execArgv.some((a) => a.startsWith('--inspect'));
  const alone = debugged || values.started || values.hosted !== undefined || values.finish || values['move-data'] || values.version || values.help;
  if (alone) {
    const { start } = await import('../server/index.mjs');
    await main(argv, start);
  } else process.exit(await underOwnStarter(values));
}
