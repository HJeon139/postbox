// The person’s hosts (#120; designs/architecture/remote-hosts.md, “Remote hosts”): adding one, renaming it or changing its settings,
// removing it, and a project’s folder on one. The hosts are in the state (s.hosts, 'host' events); Hosts
// (host-service.mjs) calls these with itself first, its host manager reaches each host’s daemon, and the turns on a
// host are reached only through its hostTurns port.

import { checkShortName } from '../../shared/host-badge.mjs';
import { HOST_ENFORCED } from '../../shared/remote-protocol.mjs';
import { checkDestination, checkHostPath, checkHostSettings } from '../../shared/remote-settings.mjs';
import { httpError } from '../helpers.mjs';
import { newId } from '../store.mjs';
import { takenBesides } from './host-machine.mjs';
import { loggedFailure } from './start-failure.mjs';

/**
 * How long removing a host waits for the turns it stopped there to end before it drops the link (#120): the daemon’s
 * grace period between SIGINT and SIGKILL is 10 s, and the stop and its answer cross the network.
 */
const REMOVE_HOST_WAIT_MS = 15000;

/** @param {import('./host-service.mjs').Hosts} hosts @param {string} id @returns {import('../../shared/remote-settings.mjs').Host} */
export function host(hosts, id) {
  const h = hosts.store.state.hosts?.[id];
  if (!h) throw httpError(404, 'That host doesn’t exist. It may have been removed.');
  return h;
}

/** A host by its SSH destination, the one the person sees. @param {import('./host-service.mjs').Hosts} hosts @param {string} name @param {string} [except] */
function hostNamed(hosts, name, except) {
  return Object.values(hosts.store.state.hosts ?? {}).find((/** @type {any} */ h) => h.id !== except && h.name === name) ?? null;
}

/**
 * Adds a host: its SSH destination, its short name if it has one, and any settings that differ from the defaults.
 * @param {import('./host-service.mjs').Hosts} hosts @param {{ name?: unknown, short?: unknown, settings?: unknown }} opts
 */
export function addHost(hosts, { name, short, settings } = {}) {
  const dest = checked(checkDestination(name));
  if (hostNamed(hosts, dest)) throw httpError(409, `${dest} is already a host.`);
  const id = newId('ho');
  const h = { id, name: dest, ...shortOf(hosts, id, short), settings: checked(checkHostSettings(settings)), createdAt: Date.now() };
  hosts.store.emit('host', h);
  return h;
}

/**
 * Renames a host, changes its short name, or changes some of its settings; settings not given keep their values. A
 * change to one the daemon enforces (HOST_ENFORCED) reaches a connected host at once: its link opens a new session,
 * whose hello sends it. Answers with the host, and its event’s seq when the store numbered it (numbered).
 * @param {import('./host-service.mjs').Hosts} hosts @param {string} id @param {{ name?: unknown, short?: unknown, settings?: unknown }} patch
 */
export function updateHost(hosts, id, { name, short, settings } = {}) {
  const h = host(hosts, id);
  const dest = name === undefined ? h.name : checked(checkDestination(name));
  if (hostNamed(hosts, dest, id)) throw httpError(409, `${dest} is already a host.`);
  // A new destination is another machine, as far as Postbox knows: a turn there now would go on there while new
  // ones went to the new one, and a resume would look for its session on the wrong machine.
  if (dest !== h.name && hosts.hostTurns.busyOn(id))
    throw httpError(
      409,
      `${h.name} can’t be renamed while agents’ turns or background jobs run there, or turns wait to go on there: they’d carry on on ${h.name} while new ones went to ${dest}. Stop them or let them finish, then rename it.`,
    );
  const { short: _was, ...rest } = h;
  // A short name not in the patch is kept as stored, unchecked: one kept before #1052’s check refused hidden
  // characters (🖥️, ❤️) would otherwise block every change to its host. The badge doesn’t show it (badgeOf).
  const kept = short === undefined ? h : { ...rest, ...shortOf(hosts, id, short) };
  // The name the old destination gave itself (host-machine.mjs) isn’t the new one’s: it goes until that one says its own.
  const { machine: _gave, refused: _no, ...unnamed } = /** @type {{ machine?: string, refused?: string }} */ (kept);
  const next = { ...(dest === h.name ? kept : unnamed), name: dest, settings: checked(checkHostSettings(settings ?? {}, h.settings)) };
  const ev = hosts.store.emit('host', next);
  const enforced = HOST_ENFORCED.some((k) => JSON.stringify(h.settings?.[k]) !== JSON.stringify(next.settings?.[k]));
  // Renamed: the manager drops the old link now, if nothing needs it, and the next use dials the new destination.
  if (dest !== h.name)
    hosts.manager?.refresh(id).catch((/** @type {any} */ e) => console.error(`Postbox couldn’t close its link to ${h.name}: ${loggedFailure(e, h.name)}`));
  else if (enforced && hosts.manager?.status(id)?.state === 'connected')
    hosts.manager.refresh(id).catch((/** @type {any} */ e) => console.error(`Postbox couldn’t send ${dest} its new settings: ${loggedFailure(e, dest)}`));
  return numbered(next, ev);
}

/**
 * Removes a host, and each project’s folder setting for it, once each turn Postbox stopped there is confirmed over
 * (refuseWhileRunning) and Postbox has removed itself from the host, or has no token here to reach it with (leaveHost).
 * designs/architecture/remote-hosts.md, “Files and cleanup”, says why.
 * @param {import('./host-service.mjs').Hosts} hosts @param {string} id @param {{ waitMs?: number }} [opts]
 */
export async function removeHost(hosts, id, { waitMs = REMOVE_HOST_WAIT_MS } = {}) {
  const h = host(hosts, id);
  const until = Date.now() + waitMs;
  const { stopped, given } = await stopTurnsOn(hosts, id, waitMs);
  await refuseWhileRunning(hosts, h, id, until);
  if (hosts.manager) await leaveHost(hosts, h, id);
  hosts.hostTurns.gone(id);
  // It may have been removed meanwhile, by a second click.
  if (!hosts.store.state.hosts?.[id]) return { ok: true, stopped: stopped.length + given };
  // As written: a project deleted behind a held commit isn’t emitted back (#119).
  for (const p of Object.values(hosts.store.pending.projects())) {
    if (!p.hostFolders || !Object.hasOwn(p.hostFolders, id)) continue;
    const { [id]: _gone, ...rest } = p.hostFolders;
    hosts.store.emit('project', { ...p, hostFolders: rest });
  }
  hosts.store.emit('host', { id, removed: true });
  return { ok: true, stopped: stopped.length + given };
}

/**
 * Stops the turns on a host, and waits up to waitMs for those it stopped to end: agents placed on it, and sessions
 * with a turn there (one that started before its agent moved, or one waiting to be attached again after a restart,
 * which no Stop reaches, and which is given up instead).
 * @param {import('./host-service.mjs').Hosts} hosts @param {string} id @param {number} waitMs
 */
async function stopTurnsOn(hosts, id, waitMs) {
  const stopped = [];
  let given = 0;
  const on = new Set(hosts.hostTurns.sessionsOn(id));
  for (const se of Object.values(hosts.store.state.sessions))
    if (hosts.personas.get(se.personaId)?.remote?.hostId === id || se.remoteTurn?.hostId === id) on.add(se.id);
  for (const sessionId of on) {
    // A turn already stopping is waited for too.
    if (hosts.hostTurns.stopOn(sessionId) || hosts.running.exitOf(sessionId)) stopped.push(hosts.running.exitOf(sessionId)?.turn.exited);
    else if (hosts.hostTurns.cancel(sessionId)) given++;
  }
  if (stopped.length) {
    /** @type {NodeJS.Timeout|undefined} */
    let timer;
    const late = new Promise((r) => {
      timer = setTimeout(r, waitMs);
    });
    await Promise.race([Promise.all(stopped), late]);
    clearTimeout(timer);
  }
  return { stopped, given };
}

/**
 * The removal is refused while the daemon hasn’t confirmed that each turn Postbox stopped there is over.
 * @param {import('./host-service.mjs').Hosts} hosts @param {any} h @param {string} id @param {number} until
 */
async function refuseWhileRunning(hosts, h, id, until) {
  const { left, noToken } = await hosts.hostTurns.confirmStops(id, Math.max(0, until - Date.now()));
  if (left.length && noToken) {
    const names = [
      ...new Set(
        left
          .map((/** @type {string} */ t) => hosts.store.state.sessions[hosts.hostTurns.stoppingSession(t) ?? '']?.handle)
          .map((x) => (x ? `@${x}` : 'an agent')),
      ),
    ];
    throw httpError(
      409,
      `${h.name}’s token isn’t on this computer any more, so Postbox can’t reach it to stop ${left.length} running ${left.length === 1 ? 'turn' : 'turns'}: ${names.join(', ')}. Install Postbox on ${h.name} again to stop them, then remove it.`,
    );
  }
  if (left.length) {
    const reached = hosts.manager?.status(id)?.state === 'connected';
    const turns = left.length === 1 ? 'a turn' : `${left.length} turns`;
    throw httpError(
      409,
      reached
        ? `${h.name} hasn’t confirmed that ${turns} there stopped, so Postbox keeps the host until it does. Try again in a moment.`
        : `${h.name} can’t be reached, so its running turns can’t be stopped; Postbox keeps the host until they can be. They’re stopped when it’s back, and then you can remove it.`,
    );
  }
}

/**
 * Postbox removes itself from the host, then forgets the link and its token.
 * @param {import('./host-service.mjs').Hosts} hosts @param {any} h @param {string} id
 */
async function leaveHost(hosts, h, id) {
  try {
    await hosts.manager.removeFromHost(id);
  } catch (e) {
    // No token here: nothing of Postbox’s there can be reached. No host: a second click removed it meanwhile.
    if (e?.code !== 'not-installed' && e?.code !== 'no-host')
      throw Object.assign(httpError(409, `${String(e?.message ?? e)} Postbox keeps ${h.name} and its token here until it can remove itself there.`), {
        code: e?.kind ?? e?.code ?? 'failed',
        next: e?.next ?? null,
      });
  }
  await hosts.manager.forget(id);
}

/**
 * Sets a project’s folder on a host, an absolute path there; null clears it, and its agents work in
 * ~/postbox-work/agent.<persona id> on that host instead (#1921) (the design, “The adapters stay”). Answers with the
 * project, and its event’s seq when the store numbered it (numbered).
 * @param {import('./host-service.mjs').Hosts} hosts @param {string} projectId @param {string} hostId @param {unknown} folder
 */
export function setProjectHostFolder(hosts, projectId, hostId, folder) {
  const p = hosts.store.pending.project(projectId);
  if (!p) throw httpError(404, 'That project doesn’t exist.');
  const h = host(hosts, hostId);
  const { [hostId]: _old, ...rest } = p.hostFolders ?? {};
  const hostFolders = folder === null ? rest : { ...rest, [hostId]: checked(checkHostPath(folder, `The project’s folder on ${h.name}`)) };
  const next = { ...p, hostFolders };
  return numbered(next, hosts.store.emit('project', next));
}

/**
 * What a save answers: what it saved, and the seq of the event that carries it, omitted while the event is held behind
 * a commit. A page folds the answer in only while its stream hasn’t yet passed that seq, as PUT /api/settings does
 * (#2725, #2766). @param {any} saved @param {any} ev  what store.emit returned
 */
function numbered(saved, ev) {
  return typeof ev?.seq === 'number' ? { ...saved, seq: ev.seq } : saved;
}

/**
 * A host’s short name as it’s kept: { short } once it has one, nothing when it has none or it was cleared, so its badge
 * is made from its destination (shared/host-badge.mjs). One another computer goes by is refused, so no two share a
 * name (#2876). @param {import('./host-service.mjs').Hosts} hosts @param {string} id @param {unknown} v
 */
function shortOf(hosts, id, v) {
  if (v === undefined || v === null) return {};
  const s = checked(checkShortName(v));
  if (s && takenBesides(hosts, id).has(s.toLowerCase())) throw httpError(409, `Another computer already goes by ${s}. Give this host another short name.`);
  return s ? { short: s } : {};
}

/** A check’s value, or its refusal as a 422. @param {import('../../shared/remote-settings.mjs').Checked} r */
function checked(r) {
  if (!r.ok) throw httpError(422, r.error);
  return r.value;
}
