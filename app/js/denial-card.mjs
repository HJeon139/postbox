// A refusal card (server/permission-cards.mjs, recordDenial): a call Claude Code refused without asking, which the
// person can allow once, always, or leave. Moved out of app/js/permission-cards.mjs, which re-exports it.

import { subagentOf } from '/shared/subagent-words.mjs';
import { api } from './client.mjs';
import { h, icon } from './dom.mjs';
import { focusComposer } from './hop-card.mjs';
import { toast } from './ui.mjs';

// Claude Code refused a call without asking you (auto mode’s check, a rule, or the mode). Unlike a permission
// card nothing is waiting: the agent has the refusal and works around it, so the card shows what happened and never
// needs you (intent.md, principle 8). Allow once or Always allow, if you choose, tells the agent to try again.
const DENIAL_DONE = {
  'allowed-once': 'Allowed once. The agent is trying again.',
  'allowed-always': 'Always allowed. The agent is trying again.',
  left: 'Left refused.',
};
const DENIAL_WHY = {
  classifier: 'auto mode’s safety check',
  rule: 'a permission rule',
  subcommandResults: 'a permission rule',
  mode: 'the permission mode',
  asyncAgent: 'a background subagent can’t ask you',
};
/** Why a host turn’s refusal has no Always allow: Postbox can’t save a rule where its Claude Code reads it (server/permission-cards.mjs, hostAlways). @param {string} by */
/** Why a refusal has no rule to allow once or always (server/permission-rules.mjs, rulesFor): a * or a chain. */
function noRuleNote(why, by) {
  if (why === 'wildcard')
    return `Claude Code reads * in a rule as a wildcard, so a rule for this command would also allow commands you haven’t seen, and there’s nothing to allow once or always. To let it run, ask ${by} to name the files instead of using *.`;
  if (why === 'paren')
    return `Claude Code would read a ) in this command as the end of its rule, so a rule for it could also allow commands you haven’t seen, and there’s nothing to allow once or always. To let it run, ask ${by} to run it without the unmatched ).`;
  return `Claude Code checks each part of a chained command (joined by &&, ||, ;, | or &) against its rules on its own, so no one rule can allow this whole line, and there’s nothing to allow once or always. To let it run, ask ${by} to run the parts as separate commands: a part that’s refused again gets a card of its own.`;
}
const onHostNote = (by) =>
  `${by} runs on a host, and Postbox can’t save a rule there, so there’s no Always allow. Allow it once and retry, or add the rule to the agent folder’s .claude/settings.local.json on the host.`;
/** @param {import('/shared/stored-types.mjs').DenialItem['rules']} rules @param {string} by */
function ruleNote(rules, by) {
  if (!rules) return 'The refusal’s rule details are unavailable.';
  return noRuleNote(rules.why, by);
}
/** @param {import('/shared/stored-types.mjs').DenialItem} it @param {string} by */
function outcomeNote(it, by) {
  if (it.status !== 'open') return h('span.answered-note', icon(it.status === 'left' ? 'x' : 'check', 'i-sm'), DENIAL_DONE[String(it.status)] ?? it.status);
  if (!it.rules?.once) return h('p.small', ruleNote(it.rules, by));
  if (it.remote) return h('p.small.dim', onHostNote(by));
  return h(
    'p.small.dim',
    'Always allow adds ',
    h('code', it.rules.always),
    ' to .claude/settings.local.json in the agent’s folder, so your terminal sessions follow it too. A deny rule in your Claude Code settings still wins.',
  );
}
/** @param {import('/shared/stored-types.mjs').DenialItem} it @param {{ threadId: string }} ctx */
export function denialBlock(it, ctx) {
  const open = it.status === 'open';
  const act = (action) =>
    api(`/api/threads/${ctx.threadId}/items/${it.id}/act`, { action })
      .then(focusComposer)
      .catch((e) => e.code === 'answered' || toast({ title: 'That didn’t go through', text: e.message, level: 'blocking' }));
  const titleId = `dn-${it.id}`;
  let by = it.handle ?? 'the agent';
  if (it.who) by = subagentOf(String(it.handle), it.who);
  // A chained command gets no rule: one for the whole line would never match (#238). Nor does one with a *, which a
  // rule reads as a wildcard (#281). server/permission-rules.mjs, rulesFor, says which in why.
  const rules = it.rules ?? {};
  const summary = it.summary ?? 'run a call';
  return h(
    'div.col.block',
    { role: 'group', 'aria-labelledby': titleId, class: open ? '' : 'answered' },
    h(
      'div.block-head',
      h('span.title.grow', { id: titleId }, `Refused: ${by} tried to ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`),
      h('span.kind', 'Refused · ', h('span.tool-name', it.tool)),
    ),
    h(
      'div.block-body',
      it.detail ? h('pre.md-code.perm-detail', h('code', it.detail)) : null,
      it.reason || DENIAL_WHY[String(it.reasonType)]
        ? h('p.small', h('b', 'Why: '), it.reason || '', DENIAL_WHY[String(it.reasonType)] ? ` (${DENIAL_WHY[String(it.reasonType)]})` : '')
        : null,
      outcomeNote(it, by),
    ),
    // Nothing to acknowledge: with no rule to offer, the card has no buttons.
    open && (rules.once || rules.always)
      ? h(
          'div.block-foot',
          rules.once ? h('button.btn', { type: 'button', onclick: () => act('once') }, 'Allow once and retry') : null,
          rules.always ? h('button.btn', { type: 'button', onclick: () => act('always') }, `Always allow ${rules.alwaysWords}`) : null,
        )
      : null,
  );
}
