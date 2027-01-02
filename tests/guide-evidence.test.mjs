// The guide’s rule that a claim carries its evidence (#2978), and the pointer to kept files it sits beside.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guideText } from '../server/adapters/guide.mjs';
import { renderMarkdown } from '../shared/markdown.mjs';

// Postbox shows a link only to an https address; any other link keeps its words and drops the address.
test('#2978 the guide’s evidence rule links what has an https address and writes the rest beside the claim, whose link would lose it', () => {
  const rule =
    guideText()
      .split('\n')
      .find((l) => l.startsWith('- Link the words of a claim')) ?? '';
  assert.match(rule, /to what shows it, if it has an https address;/);
  assert.match(rule, /else write its file and line, command or message ID beside them\./);
  assert.match(rule, /With nothing to show, say it’s unchecked or your inference\./);
  assert.match(renderMarkdown('[3 of 40 tests failed](https://github.com/o/r/actions/runs/1)'), /href="https:\/\/github\.com\/o\/r\/actions\/runs\/1"/);
  for (const address of ['/path/to/test.log', 'server/limits.mjs:12', 'it_4kQ2xY9a']) {
    assert.doesNotMatch(renderMarkdown(`[the claim](${address})`), new RegExp(address.replace(/[./]/g, '\\$&')), address);
  }
});

test('#2978 the guide says write_asset keeps a file for everyone, even in a room that has no files yet', () => {
  assert.match(guideText(), /^- Keep a file for everyone with write_asset\.$/m);
});
