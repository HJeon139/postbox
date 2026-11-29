// The person’s answer on a refusal card (#227): allow the refused call once, always, or leave it refused. Moved out of
// server/permission-cards.mjs, which had reached its length limit; it re-exports resolveDenial, so its callers don’t
// change.

import { releaseNeed } from './card-needs.mjs';
import { answeredAlready, httpError } from './helpers.mjs';
import { addAllowRule, takeBackRule } from './permission-rules.mjs';

/** Why a refusal card on a host offers no Always allow (recordDenial), nor a host card with Claude Code’s own updates. */
export const ON_HOST =
  'This agent runs on a host, and Postbox would save the rule on this computer, where that host never reads it. Allow it once, or add the rule to the agent folder’s .claude/settings.local.json on the host.';

/** Why a refusal has no rule to allow once or always, and what to do instead. @param {string} why */
function noRuleWhy(why) {
  if (why === 'wildcard')
    return 'Claude Code reads * in a rule as a wildcard, so a rule for this command would allow others too. Ask the agent to name the files instead.';
  if (why === 'paren')
    return 'Claude Code would read a ) in this command as the end of its rule, so a rule for it could allow others too. Ask the agent to run it without the unmatched ).';
  return 'Claude Code checks each part of a chained command on its own, so no one rule can allow this call. Ask the agent to run the parts as separate commands.';
}

/** The answer in progress on each refusal card, per runtime (#2003). */
const answering = new WeakMap();

/**
 * The person’s answer on a refusal card, one at a time per card. Always allow awaits the settings write before it
 * patches the card, so a second answer to the same card (a double click, a second tab, or Leave refused) waits for
 * the first and makes no write. If the first landed, the second is a repeat, which the page shows no error for; if it
 * failed, the person hears to answer again. Other cards and the permissions panel claim rules as before (#2003).
 */
export async function resolveDenial(rt, threadId, itemId, action) {
  const busy = answering.get(rt) ?? new Map();
  answering.set(rt, busy);
  const first = busy.get(itemId);
  if (first) {
    // The first lost to another writer that closed the card (code answered) counts as landed: nothing is left to answer.
    const landed = await first.then(
      () => true,
      (e) => e?.code === 'answered',
    );
    if (landed) throw answeredAlready('That refusal was already answered.');
    throw httpError(409, 'Another answer to that refusal didn’t go through. If it’s still open, answer it again.');
  }
  const answer = answerDenial(rt, threadId, itemId, action);
  busy.set(itemId, answer);
  try {
    return await answer;
  } finally {
    busy.delete(itemId);
  }
}

/** The answer itself, once this call holds the card. */
async function answerDenial(rt, threadId, itemId, action) {
  const it = rt.store.item(threadId, itemId);
  if (it?.kind !== 'denial') throw httpError(409, 'That refusal was already answered.');
  // Answered already, as the person saw it: a repeat (a double click, a second tab), which the page shows no error for (#2003).
  if (it.status !== 'open') throw answeredAlready('That refusal was already answered.');
  // A second answer sent before the first’s write is published (a double click, a second tab) finds it held (#2003).
  if (rt.store.pending.item(threadId, itemId)?.status !== 'open') throw answeredAlready('That refusal was already answered.');
  if (!['once', 'always', 'leave'].includes(action)) throw httpError(400, 'A refusal takes “once”, “always” or “leave”.');
  if (action === 'always' && it.remote) throw httpError(409, ON_HOST);
  // A chained command, or one with a *, has no rule that can allow just it (permission-rules.mjs), so neither is
  // offered (#238, #281).
  if (action !== 'leave' && !it.rules[action]) throw httpError(409, noRuleWhy(it.rules.why));
  // As written, held writes included: what it decides (the need released, the note sent, allowOnce) can follow a write
  // still behind a commit (#623, #1896).
  const se = rt.store.pending.session(it.sessionId);
  // Allowing needs the agent’s next turn: with its session gone, even behind a held commit, say so, not another reason.
  if (!se && action !== 'leave')
    throw httpError(409, 'That agent’s session is gone, so there’s no next turn to allow this in. The call stays refused, and nothing else is needed.');
  const asked = it.who ? `${it.who} (your subagent)` : 'you';
  /** @type {string | null} */
  let note = null;
  if (action === 'always') {
    const persona = se && rt.personas.forSession(se);
    const adapter = persona && rt.placement.requestAdapter(se.handle, persona);
    if (!adapter?.folderFor || !rt.readsRules(persona.backend)) throw httpError(409, 'Only Claude Code agents read permission rules.');
    const folder = await adapter.folderFor(persona, rt.s.projects[rt.s.threads[threadId]?.projectId]);
    const { file, added, claim } = await addAllowRule(folder, it.rules.always);
    // Another writer may have closed the card during the settings write (a sweep, since resolveDenial’s claim refuses a
    // second answer to this card): this answer loses, and takes back the rule it added, as allowAlways does (#2003).
    if (rt.store.pending.item(threadId, itemId)?.status !== 'open') {
      if (added) await takeBackRule(file, it.rules.always, claim);
      throw answeredAlready('That refusal was already answered.');
    }
    // Without the settings file’s path: the note is an inbox entry, which reaches the page, and the path is this computer’s.
    note = `[Postbox] The person now always allows \`${it.rules.always}\` (saved in your project’s permission rules). The step ${asked} tried, ${it.summary}, was refused before: try it again, then carry on.`;
  } else if (action === 'once') {
    // Built from the session update passes, so a rule added behind a held commit is kept (#1896).
    if (se) rt.sessions.update(se.id, (cur) => ({ allowOnce: [...(cur.allowOnce ?? []), it.rules.once] }));
    note = `[Postbox] The person allowed \`${it.rules.once}\` for your next turn only. The step ${asked} tried, ${it.summary}, was refused before: try it again exactly as before, since the allow covers only that exact call, then carry on.`;
  }
  const status = { once: 'allowed-once', always: 'allowed-always', leave: 'left' }[action];
  rt.threads.patchItem(threadId, itemId, { status, answeredAt: Date.now() });
  const words = { once: 'Allowed once', always: `Always allowed ${it.rules.alwaysWords}`, leave: 'Left refused' }[action];
  rt.threads.addItem(threadId, { kind: 'voice', text: `${words}: @${it.handle} to ${it.summary}` });
  releaseNeed(rt, se, itemId);
  // The person’s answer is an entry pointing at the card (designs/rooms-at-scale.md, “What an entry is”), with the note
  // its turn is given until Turns builds input from entries.
  if (note && se && !se.retiredFork)
    rt.delivery.send({ sessionId: se.id, threadId, source: 'answer', itemId, from: 'you', message: { kind: 'notice', text: note } });
  return { ok: true };
}
