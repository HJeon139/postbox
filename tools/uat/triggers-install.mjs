// The install triggers of a host-mode run (tools/uat/triggers-host.mjs has the rest): an older Postbox staged on a
// host, and Postbox installing its own version there by itself, or again after its folder was removed (#464), or the
// person installing it from a reply whose turn failed there as not installed (#732). They
// read what the run recorded (tools/uat/remote-facts.mjs) and the install tries in the host’s statuses
// (tools/uat/host-installs.mjs).

import { triesOf, triesWith } from './host-installs.mjs';
import { agentTurns, hostIdOf, itemsUnderTest, remoteTurns } from './remote-facts.mjs';

const hostRun = (f) => Boolean(f.hosts?.hosts?.length);

/**
 * A host with an older Postbox staged on it (#464) that read not installed before this run’s version ever connected
 * there: the setup’s record (tools/uat/hosts-run.mjs, stageOn; tools/uat/hosts-watch.mjs, hostsUp).
 */
const stagedOlder = (f) =>
  (f.hosts?.setup ?? [])
    .filter((x) => x.staged && Number.isFinite(x.notInstalled) && !(Number.isFinite(x.connected?.at) && x.connected.at <= x.notInstalled))
    .map((x) => ({
      at: x.notInstalled,
      evidence: `${x.label}, with Postbox ${x.staged} staged on it, read not installed before this run’s version ran there.`,
    }));

/**
 * A staged host (#464) where Postbox installed this run’s version by itself, once, from its recorded statuses
 * (tools/uat/host-installs.mjs), and where a turn that started after that install ended ran there and finished. The
 * setup’s record gives the version this run’s Postbox has (tools/uat/hosts-run.mjs, stageOn).
 */
function autoInstalled(f) {
  const recs = remoteTurns(f);
  return installedOnce(f).flatMap(({ x, id, installedAt }) => {
    const t = agentTurns(f).find((t) => t.status === 'done' && recs.get(t.turnId)?.hostId === id && (t.at ?? 0) > installedAt);
    if (!t) return [];
    return [
      { at: t.at, evidence: `${x.label}, staged with Postbox ${x.staged}, installed ${x.runVersion} by itself, then @${t.handle} finished a turn there.` },
    ];
  });
}

/**
 * Each staged host where this run’s version was installed by itself exactly once, with when it was.
 * @param {any} f @returns {{ x: any, id: string, installedAt: number }[]}
 */
function installedOnce(f) {
  return (f.hosts?.setup ?? [])
    .filter((x) => x.staged && typeof x.runVersion === 'string')
    .flatMap((x) => {
      const id = hostIdOf(f, x.label);
      const done = triesWith(triesOf(f, id).get(x.runVersion), new Set(['installed']));
      if (done.length !== 1) return [];
      return [{ x, id, installedAt: /** @type {number} */ (done[0].get('installed')) }];
    });
}

/**
 * #464-b2b: the first turn on a staged host, which found the older Postbox there, waited while Postbox installed its
 * own version, and then finished there. The turn’s own item appears only once it starts on the host, after the
 * install, so it’s the message that asked for it that came before the install ended.
 * @param {any} f
 */
function waitedForInstall(f) {
  const recs = remoteTurns(f);
  return installedOnce(f).flatMap(({ x, id, installedAt }) => {
    const there = agentTurns(f).filter((t) => recs.get(t.turnId)?.hostId === id);
    const first = there.sort((a, b) => (a.at ?? 0) - (b.at ?? 0))[0];
    if (first?.status !== 'done') return [];
    const asked = askedAt(f, first);
    if (asked === null || asked >= installedAt) return [];
    return [
      { at: first.at, evidence: `${x.label}’s first turn, @${first.handle}’s, waited while Postbox installed ${x.runVersion} there by itself, then finished.` },
    ];
  });
}

/**
 * When the person’s message just before a turn’s item, in its thread, was sent; null with none.
 * @param {any} f @param {{ turnId: string, threadId: string }} t @returns {number | null}
 */
function askedAt(f, t) {
  const items = f.state?.items?.[t.threadId] ?? [];
  const at = items.findIndex((it) => it?.kind === 'agent' && it.turnId === t.turnId);
  const asked = items.slice(0, Math.max(at, 0)).findLast((it) => it?.kind === 'user');
  return Number.isFinite(asked?.at) ? asked.at : null;
}

/**
 * #464-b3: on a host whose Postbox folder the tester removed (fault remove-postbox), Postbox installed it again by
 * itself with a new token, once, after the removal, and a turn that started after that finished there.
 * @param {any} f
 */
function reinstalled(f) {
  const recs = remoteTurns(f);
  return (f.hosts?.faults ?? [])
    .filter((x) => x.fault === 'remove-postbox')
    .flatMap((x) => {
      const id = hostIdOf(f, x.label);
      const after = [...triesOf(f, id)].flatMap(([version, tries]) =>
        [...tries].filter(([startedAt, outcomes]) => startedAt > x.at && outcomes.has('reinstalled')).map(([, outcomes]) => ({ version, outcomes })),
      );
      if (after.length !== 1) return [];
      const { version, outcomes } = after[0];
      const at = /** @type {number} */ (outcomes.get('reinstalled'));
      const t = agentTurns(f).find((t) => t.status === 'done' && recs.get(t.turnId)?.hostId === id && (t.at ?? 0) > at);
      if (!t) return [];
      return [
        {
          at: t.at,
          evidence: `${x.label}: its folder removed, Postbox installed ${version} there again with a new token, then @${t.handle} finished a turn there.`,
        },
      ];
    });
}

/** A reply that failed as not installed on the host, installed from once it was confirmed. @param {any} it @param {string} id */
const installedFrom = (it, id) =>
  it.kind === 'agent' && it.remote?.hostId === id && it.remote.failure === 'not-installed' && Number.isFinite(it.remote.install?.installedAt);

/**
 * #732: on a host staged with an older Postbox and the consent off, an agent’s turn failed as not installed, the
 * tester installed from its reply once (server/remote/install-reconnect.mjs records when), and the turn that sent its
 * messages again finished there. @param {any} f
 */
function installResumed(f) {
  const recs = remoteTurns(f);
  return (f.hosts?.setup ?? [])
    .filter((x) => x.staged && x.consent === false)
    .flatMap((x) => {
      const id = hostIdOf(f, x.label);
      const replies = itemsUnderTest(f).filter((it) => installedFrom(it, id));
      // One install: the route installs from a reply once (install-reconnect.mjs), so each reply here is one install,
      // and a second reply installed from is a finding, not this.
      if (replies.length !== 1 || replies[0].status !== 'retried') return [];
      const it = replies[0];
      const at = it.remote.install.installedAt;
      const t = agentTurns(f).find((t) => t.handle === it.handle && t.status === 'done' && (t.at ?? 0) > at && recs.get(t.turnId)?.hostId === id);
      if (!t) return [];
      return [
        {
          at: t.at,
          evidence: `${x.label}, staged with Postbox ${x.staged} and its consent off: @${it.handle}’s turn failed as not installed, you installed this run’s version from its reply, and the turn that sent it again finished there.`,
        },
      ];
    });
}

/** @type {Record<string, { issue: number, says: string, recorded: (f: any) => boolean, run: (f: any) => { at: number|null, evidence: string }[] }>} */
export const INSTALL_TRIGGERS = {
  'host-staged-older': {
    issue: 464,
    says: 'a host with an older Postbox on it read not installed, before this run’s version was installed there',
    recorded: hostRun,
    run: stagedOlder,
  },
  'host-auto-installed': {
    issue: 464,
    says: 'Postbox installed its own version by itself, once, on a host with an older one, and a turn then ran there',
    recorded: hostRun,
    run: autoInstalled,
  },
  'host-reinstalled': {
    issue: 464,
    says: 'Postbox installed itself again with a new token, once, on a host whose Postbox folder was removed, and a turn then ran there',
    recorded: hostRun,
    run: reinstalled,
  },
  'host-turn-waited-install': {
    issue: 464,
    says: 'the first turn on a host with an older Postbox waited while Postbox installed its own version there, then finished',
    recorded: hostRun,
    run: waitedForInstall,
  },
  'turn-install-resumed': {
    issue: 732,
    says: 'a turn on a host with an older Postbox and the consent off failed as not installed, and after one Install this Postbox and reconnect its messages went again in a turn that finished there',
    recorded: hostRun,
    run: installResumed,
  },
};
