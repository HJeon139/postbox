// The design’s table of what Postbox sends the daemon (designs/architecture/remote-hosts.md, “Postbox and the daemon”)
// is one table, as Postbox renders it, and its reply row gives the images’ budget as the code has it (#2581, round 9’s
// review: a blank line split the table, and the row said MB where the limit is MiB).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { renderMarkdown } from '../shared/markdown.mjs';

const doc = fs.readFileSync(new URL('../designs/architecture/remote-hosts.md', import.meta.url), 'utf8');
const section = doc.slice(doc.indexOf('## Postbox and the daemon'), doc.indexOf('The daemon sends back stream lines'));

test('every message Postbox sends the daemon is a row of the one table', () => {
  const html = renderMarkdown(section);
  const tables = html.match(/<table[\s\S]*?<\/table>/g) ?? [];
  assert.equal(tables.length, 1, 'one table');
  for (const name of ['hello', 'reply', 'features', 'file-read', 'file-end', 'check', 'signins', 'stop', 'ack', 'remove'])
    assert.match(tables[0], new RegExp(`<code>${name}\\b`), `${name} is in the table`);
});

test('the reply row gives the images’ budget in MiB, as REVIEW_PICTURES has it', () => {
  const row = section.split('\n').find((l) => l.startsWith('| `reply {')) ?? '';
  assert.equal(REVIEW_PICTURES.bytes, 2.5 * 1024 * 1024);
  assert.match(row, /at most 8 and 2\.5 MiB in all/);
  assert.equal(REVIEW_PICTURES.count, 8);
});
