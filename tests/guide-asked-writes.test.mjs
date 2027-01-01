// A write outside the conversation (#112, #2625): drafted first in a review block requiring the person, unless they asked
// for it. On 23 December 2026 a GPT agent held two pull requests the person had asked for behind a draft and a confirm, and
// parked them until the person came back. The owner decided an explicit ask is enough.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { guideText } from '../server/adapters/guide.mjs';

test('a write outside the conversation is made directly when the person asked for it, and drafted first otherwise (#112, #2625)', () => {
  const first = guideText().split('\n## ')[0];
  assert.match(
    first,
    /^- A write outside this conversation \(a document, an issue, a message, through any tool\) → if the person asked for it, make it directly; otherwise first its draft in a review block requiring "you", and make the call once they approve\.$/m,
  );
  const gpt = readFileSync(new URL('../server/personas/gpt.md', import.meta.url), 'utf8');
  for (const text of [first, gpt]) assert.doesNotMatch(text, /even when asked to create it/);
  assert.match(gpt, /Before a write outside this conversation that the person didn’t ask for, first show its draft in a review block/);
});
