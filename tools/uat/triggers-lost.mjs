// #2294’s trigger of a host-mode run, woken-turn-replayed (tools/uat/triggers.mjs has the rest): after the tester
// cut Postbox off a host until its link gave up (fault lose-link, tools/uat/hosts-lose-link.mjs), a turn another agent
// had woken there was lost, and was replayed to its end once the host was back. needs-nothing
// (tools/uat/room-checks-needs.mjs) judges what the agent needed the person for meanwhile.

import { hostIdOf, itemsUnderTest } from './remote-facts.mjs';

/**
 * A turn another agent woke on a host whose link gave up (fault lose-link): its session’s events read lost after the
 * fault, then running with another turn of Postbox’s on the same host turn, which is the replay, and that turn’s reply,
 * still under the agent that woke it, finished (#2294). @param {any} f
 */
function wokenReplayed(f) {
  return (f.hosts?.faults ?? [])
    .filter((x) => x.fault === 'lose-link')
    .flatMap((x) => {
      const hostId = hostIdOf(f, x.label);
      const on = (f.events ?? []).filter((e) => e.type === 'session' && e.data?.remoteTurn?.hostId === hostId).map((e) => e.data);
      return on.flatMap((lost, i) => {
        if (lost.remoteTurn.state !== 'lost' || (lost.updatedAt ?? 0) < x.at || on[i - 1]?.remoteTurn.state === 'lost') return [];
        const again = on
          .slice(i)
          .find((se) => se.id === lost.id && se.remoteTurn.turn === lost.remoteTurn.turn && se.remoteTurn.rtTurn !== lost.remoteTurn.rtTurn);
        const reply =
          again && itemsUnderTest(f).find((it) => it.kind === 'agent' && it.turnId === again.remoteTurn.rtTurn && it.woke?.by && it.status === 'done');
        return reply
          ? [
              {
                at: reply.at ?? null,
                evidence: `${x.label}: @${reply.handle}’s turn, woken by @${reply.woke.by}, was lost with the link, then replayed and finished.`,
              },
            ]
          : [];
      });
    });
}

export const LOST_TRIGGERS = {
  'woken-turn-replayed': {
    issue: 2294,
    says: 'a turn another agent woke was lost when the link to its host gave up, and was replayed to its end once the host was back',
    recorded: (/** @type {any} */ f) => Boolean(f.hosts?.hosts?.length),
    run: wokenReplayed,
  },
};
