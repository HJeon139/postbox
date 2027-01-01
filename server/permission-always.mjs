// What Always allow offers on a permission card (server/permission-cards.mjs): the harness’s own suggestions, or the
// rule Postbox makes and saves itself, for this folder or for a host.

import { fromHostsCopy } from './adapters/hosts-copy.mjs';
import { hostWhere } from './host-rules.mjs';
import { cleanRule, rulesFor } from './permission-rules.mjs';

/**
 * What Always allow offers on a card, or null for none (designs/architecture/permissions.md, “Answers on a permission
 * card”): a harness’s own offer, `{ lines, updates, harness: true }`, as it is, since the harness saves that rule
 * itself (#324); otherwise the rule Postbox makes for a refusal, for the CLI’s prompt tool, which sends no suggestions.
 * hostId: the host of the turn that asked, for a host prompt; where the rule is kept then, and what the card says.
 * @param {any} rt @param {any} se
 * @param {{ tool: unknown, input: any, suggestions: unknown, suppressAlways: boolean, hostId?: string | null }} req
 */
export function alwaysFor(rt, se, { tool, input, suggestions, suppressAlways, hostId = null }) {
  if (suppressAlways) return null;
  // A child here in a host’s copy reads no project’s rules, and its folder’s are a copy’s: no rule saved anywhere would
  // hold for it, so it’s offered none (#2592; hosts-copy.mjs).
  if (fromHostsCopy(rt.persona?.(se.personaId))) return null;
  // None on a host’s card: the harness would save its rule on the host, where the card says this computer.
  if (isHarnessOffer(suggestions)) return hostId ? null : suggestions;
  if (suggestions !== null && suggestions !== undefined) return null;
  const persona = rt.persona(se.personaId);
  // For a turn on a host, Postbox keeps the rule for that host (host-rules.mjs), and the card says so.
  return rt.readsRules(persona?.backend) ? postboxAlways(String(tool ?? '').slice(0, 121), input, hostWhere(rt, hostId)) : null;
}

/**
 * Always allow for a prompt without suggestions (the CLI’s prompt tool sends none): the broader rule a refusal card
 * offers (permission-rules.mjs, rulesFor), which Postbox saves in the folder’s local settings itself, or, for an agent on
 * a host, in its store for that host; where says so in words then.
 * @param {string} tool @param {any} input @param {string | null} [where]
 */
function postboxAlways(tool, input, where = null) {
  if (!tool || tool.length > 120) return null;
  const r = rulesFor(tool, input && typeof input === 'object' ? input : {});
  // A rule too long to keep, or none (a chained command, which no one rule can allow, #238), isn’t offered.
  if (!r.always || cleanRule(r.always) !== r.always) return null;
  return {
    updates: null,
    saves: r.always,
    lines: [{ text: `Always allow ${r.always} ${where ?? 'in this folder (.claude/settings.local.json)'}`, rule: r.always }],
    moved: null,
    words: r.alwaysWords,
  };
}

/** Whether suggestions are a harness’s own Always allow, which it saves itself (#324). @param {unknown} suggestions */
const isHarnessOffer = (suggestions) => typeof suggestions === 'object' && suggestions !== null && /** @type {any} */ (suggestions).harness === true;
