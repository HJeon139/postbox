// Which names a child here of a parent on a host may not bring back (#2592; designs/architecture/child-sessions.md, “On
// another computer”, the sixth security rule): a harness’s setup, and any name a Mac reads as one.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSetupName } from '../server/remote/host/child-setups.mjs';

test('#2592 a name a Mac reads as a setup’s is one, folded through upper case', () => {
  // A dotless ı has no lower-case fold to i, only an upper-case one to I: lower case alone misses it.
  for (const name of ['.kiro', '.KIRO', '.kıro', '.claude', '.c\u200claude', '.Codex']) assert.ok(isSetupName(name), name);
  for (const name of ['.kiro2', 'kiro', '.claudes']) assert.equal(isSetupName(name), false, name);
});
