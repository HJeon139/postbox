// A reviewer on a host asks to see another agent’s app (#417). view_app can’t send a picture across to a host yet, so
// its answer there carries what Postbox knows without one: the app’s current version and its browser check, and the
// read_message call that gives its code. It never sends the reviewer to the person, who may be away. Over
// tests/fake-daemon.mjs, as tests/remote-read-app.test.mjs runs; nothing here starts a process or a browser.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig, running, settled, until } from './remote-turns-helpers.mjs';

test('#417 view_app on a host answers with the app’s check and how to read its code, not “ask the person”', async () => {
  const r = rig();
  // The app's author is on a second host, as in the issue: its show_app is applied as a host's is, through toolsFor.
  const other = r.rt.addHost({ name: 'other.example.com' });
  const p = r.rt.createPersona({ handle: 'maker', backend: 'claude-code' });
  r.store.emit('persona', { ...r.rt.persona(p.id), remote: { hostId: other.id } });
  assert.notEqual(other.id, r.host.id);
  const maker = r.rt.ensureSession(r.t.id, p.id);
  const tools = r.rt.toolsFor(maker.id);
  assert.notEqual(tools.show_app({ id: 'lab', title: 'Lab', code: '<p>one</p>' }).ok, false);
  assert.notEqual(tools.update_app({ id: 'lab', code: '<p>two</p>' }).ok, false);
  // A problem its author can't fix is recorded as a note, and wakes no one: the author's host has no link here.
  r.rt.appCheck('lab', { version: 2, problems: [{ code: 'no-answer', message: 'The app didn’t answer the check.' }] });

  const turn = await running(r, '@coder review the app lab');
  const id = r.d.tool(turn, 'view_app', { appId: 'lab' });
  await until(() => r.d.replies.some((x) => x.id === id), 'the reply');
  const reply = r.d.replies.find((x) => x.id === id);
  assert.equal(reply.ok, false, 'no picture crosses to a host yet');
  assert.match(reply.text, /App lab, v2\. Browser check: note\./, reply.text);
  assert.match(reply.text, /no-answer: The app didn’t answer the check\./, 'the check’s problems');
  assert.match(reply.text, /read_message \{ id: "lab" \}/, 'how to read its code');
  assert.doesNotMatch(reply.text, /ask the person/i);
  r.d.end(turn);
  await settled(r);
});
