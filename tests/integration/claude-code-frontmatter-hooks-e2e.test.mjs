// This end-to-end test (#871) verifies `disableAllHooks` suppresses approving PreToolUse hooks in a project skill’s or
// subagent’s frontmatter in Ask me, while a control turn in Run everything proves they load. It’s opt-in via
// POSTBOX_E2E_CLAUDE=1 with `claude` on PATH; its harness is in claude-e2e.mjs.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { landed, pushCard, pushTurn, TURN_MS, why } from './claude-e2e.mjs';

const ADAPTERS = /** @type {const} */ ([['claude-code', why]]);

for (const [hooksIn, owner] of /** @type {const} */ ([
  ['skill', 'a skill’s'],
  ['agent', 'a subagent’s'],
])) {
  for (const [backend, skip] of ADAPTERS) {
    test(`#871 ${backend} in Ask me: ${owner} frontmatter hook that approves doesn’t run, and the push waits on a card`, {
      skip,
      timeout: TURN_MS + 60_000,
    }, async (t) => {
      const r = await pushTurn(t, backend, 'ask', hooksIn);
      assert.ok(pushCard(r.answered), `a permission card for the push should show; the agent said: ${r.said.slice(0, 500)}`);
      assert.equal(landed(r.bare), false, 'refs/heads/e2e should not be on the remote');
      assert.equal(existsSync(r.markers.frontmatter), false, `${owner} frontmatter hook should not run`);
    });

    // The control, so “the hook doesn’t run” can’t pass because the skill or subagent never loaded, or never ran.
    test(`#871 control: ${backend} in Run everything, ${owner} frontmatter hook runs`, { skip, timeout: TURN_MS + 60_000 }, async (t) => {
      const r = await pushTurn(t, backend, 'bypass', hooksIn);
      assert.equal(existsSync(r.markers.frontmatter), true, `${owner} frontmatter hook should run; the agent said: ${r.said.slice(0, 500)}`);
    });
  }
}
