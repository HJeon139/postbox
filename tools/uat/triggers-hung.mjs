// #872’s trigger of a host-mode run, host-hung-killed (tools/uat/triggers-host.mjs has the rest): after the tester
// stopped a turn’s runner on a host (fault stop-runner), its daemon ended the turn interrupted, and Postbox resumed it
// on its own as one new turn that finished. Read from the fault’s record (the host turn it stopped; with none, it
// never fires) and the history’s session events in order: that turn reads interrupted and never running again, no
// other host turn of its session started before that end, and the session’s next host turn there finished with no
// message of the person’s before it. An `ended` with unkilled reads interrupted too, but Postbox never resumes that
// one on its own (#872). Host status events aren’t read: the host stays connected throughout.

import { agentTurns, hostIdOf, itemsUnderTest } from './remote-facts.mjs';
import { placeOf } from './room-events.mjs';

/** The history’s session events with a remote turn on one host, in order. @param {any} f @param {string} hostId */
const onHostEvents = (f, hostId) =>
  (f.events ?? [])
    .filter((e) => e?.type === 'session' && e.data?.remoteTurn?.hostId === hostId && typeof e.data.remoteTurn.turn === 'string')
    .sort((a, b) => placeOf(a) - placeOf(b))
    .map((e) => ({ sessionId: e.data.id, ...e.data.remoteTurn }));

/**
 * Whether the old host turn had a second start: another host turn of its session started before it ended, or it read
 * running again after. @param {any[]} evs  its session’s events on the host @param {string} turn @param {number} end
 */
function secondStart(evs, turn, end) {
  const first = evs.findIndex((e) => e.turn === turn);
  if (evs.slice(first, end).some((e) => e.turn !== turn)) return true;
  return evs.slice(end + 1).some((e) => e.turn === turn && e.state === 'running');
}

/** @param {any} f */
function hungKilled(f) {
  return (f.hosts?.faults ?? [])
    .filter((x) => x.fault === 'stop-runner' && typeof x.turn === 'string')
    .flatMap((x) => {
      const all = onHostEvents(f, hostIdOf(f, x.label));
      const ended = all.find((e) => e.turn === x.turn && e.state === 'interrupted');
      if (!ended) return [];
      const evs = all.filter((e) => e.sessionId === ended.sessionId);
      const end = evs.findIndex((e) => e.turn === x.turn && e.state === 'interrupted');
      if (secondStart(evs, x.turn, end)) return [];
      const next = evs.slice(end + 1).find((e) => e.turn !== x.turn);
      const t = next && agentTurns(f).find((t) => t.turnId === next.rtTurn);
      if (t?.status !== 'done') return [];
      // A message of the person’s in between starts a turn of its own: only a turn with none is Postbox’s resume (the
      // tester has no Resume action).
      const asked = itemsUnderTest(f).some((it) => it.kind === 'user' && it.threadId === t.threadId && it.at > x.at && it.at < (t.at ?? 0));
      if (asked) return [];
      return [
        {
          at: t.at,
          evidence: `${x.label}: @${t.handle}’s runner (process ${x.pid}) stopped; its turn ended interrupted once, Postbox resumed it on its own, and the resumed turn finished.`,
        },
      ];
    });
}

/** @type {Record<string, { issue: number, says: string, recorded: (f: any) => boolean, run: (f: any) => { at: number|null, evidence: string }[] }>} */
export const HUNG_TRIGGERS = {
  'host-hung-killed': {
    issue: 872,
    says: 'a turn whose runner on a host was stopped ended interrupted once, and Postbox resumed it on its own, and it finished',
    recorded: (f) => Boolean(f.hosts?.hosts?.length),
    run: hungKilled,
  },
};
