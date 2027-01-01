// A Postbox’s hello (#120; designs/architecture/remote-hosts.md, “The daemon” and “Postbox and the daemon”): the
// protocol version and the host’s token, one driver at a time
// unless a hello takes over, and the welcome, with the programs found, the problems and every turn folder.

import { hostname } from 'node:os';
import { HOST_DEFAULTS, PROTOCOL_VERSION, RELAY_PREFIX, REMOTE_LIMITS } from '../../../shared/remote-protocol.mjs';
import { tokenMatches } from './daemon-files.mjs';
import { findWithLogin, welcomeLoginPath } from './daemon-login.mjs';
import { fail, send } from './daemon-reply.mjs';
import { checkIdle, scan } from './daemon-scan.mjs';
import { closeRelays, connectRelays, planRelays } from './relay.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */

/**
 * The lingering warning, from the host’s facts, before each welcome, so the first one has it whether or not a turn
 * has run, and it goes once lingering is on. launchRunner’s rule: a runner goes into a systemd user scope only with
 * `detach: 'auto'` where logind kills a user’s processes at logout, and only a scoped runner ends at the last logout
 * (without the scope, a probe saw turns survive with lingering off). Two quick commands, so it’s asked each time.
 */
/** @param {Daemon} d */
function checkLinger(d) {
  const facts = d.settings.detach === 'auto' ? d.logind() : null;
  if (facts?.killUserProcesses === true && facts.linger === false)
    d.problems.set(
      'no-linger',
      'Lingering is off for this user, so turns end when the last session on the host ends. Run “loginctl enable-linger” on the host to keep them running.',
    );
  else d.problems.delete('no-linger');
}

/**
 * Why a hello ends the driver it replaces. A relay speaks for the Postbox driving a newer daemon (#759), which may be
 * the one that started these turns, so its takeover doesn’t settle their asked calls (#612).
 * @param {boolean} same @param {unknown} instance
 */
function closeReason(same, instance) {
  if (same) return 'replaced';
  return typeof instance === 'string' && instance.startsWith(RELAY_PREFIX) ? 'relayed' : 'taken-over';
}

/**
 * Whether the driver’s `features` are known now: Postbox sends them as its first message after the welcome, so its
 * first message is them, or says that Postbox is older and sends none (or, if it sends nothing, the broker’s wait,
 * FEATURES_WAIT_MS). The calls the broker held for them go then (broker-pictures.mjs, sendTool).
 * @param {Daemon} d @param {Conn} c @param {any} [m]  the message, if one came
 */
export function featuresKnown(d, c, m) {
  if (c.featuresKnown || c.closed || d.driver !== c) return;
  if (m?.type === 'features') c.images = m.images === true;
  c.featuresKnown = true;
  d.brk.features?.();
}

/**
 * What the welcome says of the host: the programs found, the problems and every turn folder, and its own name, which
 * names a host Postbox reaches by an IP address (#2716).
 * @param {Daemon} d @param {NonNullable<Daemon['programs']>} programs @param {any[]} turns
 */
function welcomeOf(d, programs, turns) {
  const problems = [...programs.problems, ...[...d.problems].map(([code, text]) => ({ code, message: text }))].slice(0, REMOTE_LIMITS.problems);
  const { node, harnesses } = programs;
  return { version: PROTOCOL_VERSION, home: d.home, node, harnesses, problems, turns, loginPath: welcomeLoginPath(d), machine: hostname() };
}

/** @param {Daemon} d @param {Conn} c @param {any} m */
export async function hello(d, c, m) {
  if (m.version !== PROTOCOL_VERSION)
    return fail(
      c,
      'version',
      `This host’s daemon speaks protocol ${PROTOCOL_VERSION}, and Postbox sent ${m.version}. Install this Postbox’s version on the host.`,
      'hello',
    );
  if (!tokenMatches(d, m.token))
    return fail(c, 'bad-token', `The token doesn’t match the host’s, in ~/.postbox-remote/token. Reinstall Postbox on the host.`, 'hello');
  if (d.driver && d.driver !== c && !d.driver.closed) {
    const old = d.driver;
    // The same Postbox back: its old connection is one whose ssh died before this host noticed.
    const same = typeof m.instance === 'string' && old.instance === m.instance;
    if (!same && !m.takeover) return fail(c, 'busy', 'Another Postbox is using this host. Take over to use it from here.', 'hello');
    if (same) d.log(`Connection ${c.id} replaced ${old.id}, the same Postbox’s.`);
    else {
      d.log(`Connection ${c.id} took over from ${old.id}.`);
      fail(old, 'taken-over', 'Another Postbox took over this host.');
    }
    old.close(closeReason(same, m.instance));
  }
  c.instance = typeof m.instance === 'string' ? m.instance : null;
  d.driver = c;
  c.ready = true;
  d.settings = { ...HOST_DEFAULTS, ...(m.settings ?? {}) };
  await findWithLogin(d);
  if (c.closed || !d.programs) return;
  checkLinger(d);
  const turns = await scan(d);
  const welcome = welcomeOf(d, d.programs, turns);
  // The turns this host still runs under an older Postbox, relayed to that version’s daemon (#759): planned before the
  // welcome, so the snapshots Postbox sends once welcomed go there, and connected after it.
  const relays = await planRelays(d, c, m).catch((e) => {
    d.log(`Relaying older turns failed: ${e.message}`);
    return [];
  });
  if (c.closed) return closeRelays(d, c);
  try {
    // claudeChecks: a turn’s start may carry claude’s version floor, which this daemon checks there (#1084).
    // keepsJobs: a stop may name background jobs to keep, and they can be asked about (daemon-jobs.mjs, #1614).
    await send(c, 'welcome', { ...welcome, claudeChecks: true, keepsJobs: true });
    checkIdle(d);
    await d.brk.hello?.((type, body) => send(c, type, body));
  } catch (e) {
    // The planned relays would hold Postbox’s lines for their turns with no hello to send them after.
    closeRelays(d, c);
    throw e;
  }
  // Not awaited: the driver’s next messages don’t wait on another daemon.
  connectRelays(d, relays).catch((e) => d.log(`Relaying older turns failed: ${e.message}`));
}
