#!/usr/bin/env node
// A stand-in agy that runs one command as agy 1.6.0 does (recorded 17 December 2026, #1606): it asks the hook, runs what
// the hook gives back in a shell that leads a session of its own, says how it ended, and exits. The command is the
// message’s text after “run:”, and “late:” before it is how many milliseconds after the shell’s exit it says so.
import { spawn } from 'node:child_process';
import { recordGroup } from '../../../server/remote/host/agy-group.mjs';

const conversation = 'de2f024b-0bc0-4269-b369-57ac1cfe2e06';
const say = (/** @type {object} */ e) => process.stdout.write(`${JSON.stringify(e)}\n`);
const command = /run:([^\n]*)/.exec(process.argv.join('\n'))?.[1]?.trim() ?? 'true';
const step = (/** @type {string} */ state, /** @type {object} */ more = {}) =>
  say({
    event: 'step_update',
    step_update: {
      conversation_id: conversation,
      step_index: 2,
      state,
      step_type: 'tool',
      tool_name: 'run_command',
      tool_info: { name: 'run_command', parameters: { CommandLine: command }, ...more },
    },
  });

say({ event: 'init', conversation_id: conversation, init: { model: 'm' } });
step('ACTIVE');
const call = { conversationId: conversation, stepIdx: 2, toolCall: { name: 'run_command', args: { CommandLine: command } } };
const { overwrite } = recordGroup({ decision: 'allow' }, call, { ...process.env, SHELL: '/bin/sh' });
const shell = spawn('/bin/sh', ['-c', overwrite?.CommandLine ?? command], { detached: true, stdio: 'ignore' });
const late = Number(/late:(\d+)/.exec(process.argv.join('\n'))?.[1] ?? 0);
shell.on('exit', async (code) => {
  await new Promise((r) => setTimeout(r, late));
  step('DONE', { output: `Command exited with code ${code}.` });
  // A reply, so the turn ends as done, and a check can wake the agent after it (#1614).
  say({ event: 'step_update', step_update: { conversation_id: conversation, step_index: 3, state: 'DONE', step_type: 'agent_response', text_delta: 'Done.' } });
  say({ event: 'result', result: { conversation_id: conversation, status: 'SUCCESS', response: 'Done.' } });
});
