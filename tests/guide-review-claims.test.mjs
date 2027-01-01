// #2585: a Codex agent asked for a review through start_agent had a subagent of its own review the work, which nobody in
// the room saw, and told the person “Review passed”. Each turn says a review counts only when it’s in the conversation.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';

const CLAIM =
  /Say work was reviewed only when the review is in this conversation: a review block’s verdict, or a temporary agent’s result\. A subagent’s isn’t one\./;

test('#2585 each turn says a review counts only in the conversation, never a subagent’s', () => {
  for (const backend of ['codex', 'kiro-cli', 'antigravity-cli', 'claude-code']) {
    const text = turnFacts({ persona: { handle: 'dev', backend, tools: ['shell'] }, handles: ['dev'] });
    assert.match(text, CLAIM, backend);
  }
});
