// #1921: an agent’s default working folder on a host, when its project names none, is named by the persona’s id, as
// its memory folder is. A new persona given a deleted one’s handle starts in a folder of its own, not in the old one’s,
// whose leftover instructions (.kiro, CLAUDE.md) the harness would load.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newId } from '../server/ids.mjs';
import { defaultHostFolder } from '../server/remote/turns-start.mjs';
import { HANDLE } from '../shared/limits.mjs';

test('#1921 two personas with the same handle get folders of their own on a host, named by id', () => {
  const gone = { id: 'pe_old1', handle: 'coder' };
  const reused = { id: 'pe_new2', handle: 'coder' };
  assert.equal(defaultHostFolder('/home/user', gone), '/home/user/postbox-work/agent.pe_old1');
  assert.equal(defaultHostFolder('/home/user', reused), '/home/user/postbox-work/agent.pe_new2');
  assert.notEqual(defaultHostFolder('/home/user', gone), defaultHostFolder('/home/user', reused));
});

test('#1921 the folder is one name under postbox-work whatever the id holds, and a root home has no double slash', () => {
  assert.equal(defaultHostFolder('/', { id: 'pe_a' }), '/postbox-work/agent.pe_a');
  assert.equal(defaultHostFolder('/home/user', { id: '../x/y' }), '/home/user/postbox-work/agent.___x_y');
});

test('#1921 a folder named by id is never a handle’s folder, nor inside one, even for a handle that reads as an id', () => {
  const persona = { id: newId('pe'), handle: 'coder' };
  // A persona from before #1921 whose handle is the other one’s id: HANDLE accepts it, and its folder is on the host.
  const legacy = persona.id;
  assert.match(legacy, HANDLE, 'a handle can read as a persona id');
  const own = defaultHostFolder('/home/user', persona);
  const theirs = `/home/user/postbox-work/${legacy}`;
  assert.notEqual(own, theirs);
  assert.equal(own.startsWith(`${theirs}/`), false, 'not inside it either, where its instructions would load');
  assert.doesNotMatch(own.split('/').at(-1), HANDLE, 'no handle names the folder');
});
