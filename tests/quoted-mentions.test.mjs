// A name inside quotation marks asks for no agent the room doesn’t have (#1975): an agent that quotes a transcript line,
// “9:00 AM You @researcher what did…”, isn’t asking the person to add @researcher. An agent in the room still wakes
// on any mention (designs/rooms-at-scale.md, “Which mention wakes”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onlyInQuotes } from '../shared/text.mjs';

test('onlyInQuotes: a mention inside curly or straight double quotes, and nowhere else', () => {
  assert.equal(onlyInQuotes('It read “9:00 AM You @researcher what did the 1.9 retro decide…”.', 'researcher'), true);
  assert.equal(onlyInQuotes('The log says "You @researcher what did the retro decide" at 9:00.', 'researcher'), true);
  assert.equal(onlyInQuotes('“The first line,\nthen @researcher on the next.”', 'researcher'), true, 'a curly quote may run over lines');
  assert.equal(onlyInQuotes('@Researcher, in “a quote”', 'researcher'), false, 'outside quotes');
  assert.equal(onlyInQuotes('It said “ask @researcher”, so @researcher please look.', 'researcher'), false, 'one inside and one outside is outside');
  assert.equal(onlyInQuotes('It’s @researcher’s turn, isn’t it?', 'researcher'), false, 'apostrophes are no quote');
  assert.equal(onlyInQuotes("It's @researcher's turn, isn't it?", 'researcher'), false, 'straight apostrophes are no quote');
  assert.equal(onlyInQuotes('An "unclosed quote\nand @researcher on the next line"', 'researcher'), false, 'a straight quote ends at its line');
  assert.equal(onlyInQuotes('“ask @critic”', 'researcher'), false, 'another handle');
  assert.equal(onlyInQuotes('No mention at all.', 'researcher'), false, 'not named');
});

test('onlyInQuotes: code and blockquotes are still left out, as parseMentions leaves them', () => {
  assert.equal(onlyInQuotes('“ask @researcher” and `@researcher`', 'researcher'), true, 'the code span names no one');
  assert.equal(onlyInQuotes('“ask @researcher”\n> @researcher said so', 'researcher'), true, 'nor does the blockquote');
  assert.equal(onlyInQuotes('`“@researcher”`', 'researcher'), false, 'a quote inside code names no one at all');
});
