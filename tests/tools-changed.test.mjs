// An agent whose session resumes after Postbox’s tools changed is told which, once (server/tools-changed.mjs). A resumed
// Claude Code agent kept start_agent’s schema from before an upgrade, with no `tasks`, said the tool “takes one task per
// call”, and made three calls (the long room, 18 December 2026); a new agent on the same build saw the new schema.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolsChangedNote, toolsSeen } from '../server/tools-changed.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';

const message = { kind: 'user', text: 'Go' };
const seen = toolsSeen();

test('a session that saw these tools hears nothing; one whose tool changed hears its name, and to load it again', () => {
  assert.equal(toolsChangedNote({ backendState: { sessionId: 's1', toolsSeen: seen } }, message), '');
  const older = { ...seen, start_agent: 'old', show_block: 'old' };
  const note = toolsChangedNote({ backendState: { sessionId: 's1', toolsSeen: older } }, message);
  assert.match(note, /^\[Postbox\] Postbox’s tools changed since your last turn: show_block, start_agent\./);
  assert.match(note, /what you have of them is out of date\. Load them again before you use them/);
});

test('a tool that’s new is named too, and one gone isn’t', () => {
  const { start_agent: _, ...without } = seen;
  const note = toolsChangedNote({ backendState: { sessionId: 's1', toolsSeen: { ...without, gone_tool: 'x' } } }, message);
  assert.match(note, /changed since your last turn: start_agent\./);
  assert.doesNotMatch(note, /gone_tool/);
});

test('a session that ran before Postbox kept what it saw hears that its tools may have changed; a new one hears nothing', () => {
  assert.match(toolsChangedNote({ backendState: { sessionId: 's1' } }, message), /may have changed since your session started/);
  for (const se of [{}, { backendState: {} }, { backendState: undefined }]) assert.equal(toolsChangedNote(se, message), '');
});

test('a command, the whole of its prompt, carries no note; it waits for the next turn', () => {
  assert.equal(toolsChangedNote({ backendState: { sessionId: 's1' } }, { ...message, slash: true }), '');
});

test('every tool the agents get is in what a session keeps', () => {
  assert.deepEqual(Object.keys(seen).sort(), TOOL_DEFS.map((d) => d.name).sort());
});
