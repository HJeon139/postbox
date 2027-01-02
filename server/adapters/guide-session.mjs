// What Postbox knows of an agent’s session, in each turn’s facts (guide.mjs, turnFacts).

import { factsText, runsWith } from '../../shared/agent-facts.mjs';
import { DEFAULT_EFFORT, DEFAULT_MODEL } from './setup.mjs';

/** What Postbox knows about this session’s backend, model and effort (#131): this session’s, not another command’s. */
export function sessionText(session, persona) {
  const facts = runsWith(session, persona, { defaultModel: DEFAULT_MODEL, defaultEffort: DEFAULT_EFFORT });
  const text = facts.mock
    ? `Postbox runs you with ${factsText(facts)}.`
    : facts.answered
      ? `Your last turn ran on ${factsText(facts)}.`
      : `Postbox has you set to ${factsText(facts)}, and hasn’t recorded an answered turn yet.`;
  return `## Your session\n\n${text} That’s this session; a command you run may use other settings.`;
}
