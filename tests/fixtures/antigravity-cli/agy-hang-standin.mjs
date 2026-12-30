#!/usr/bin/env node
// A stand-in agy for tests/process/agy-give-up.test.mjs (#2880): replays the recorded error_message stream shapes
// (duration_seconds: 0 while retrying; no duration_seconds when giving up) as a real process.

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { recordGroup } from '../../../server/remote/host/agy-group.mjs';

const CID = 'de2f024b-0bc0-4269-b369-57ac1cfe2e06';
const say = (/** @type {object} */ e) => process.stdout.write(`${JSON.stringify(e)}\n`);
const prompt = process.argv.join('\n');
const mode = [...prompt.matchAll(/mode:([\w-]+)/g)].at(-1)?.[1] ?? 'hang-no-result';
const pidFile = [...prompt.matchAll(/pidfile:([^\s]+)/g)].at(-1)?.[1] ?? null;
const groupsFile = [...prompt.matchAll(/groupsfile:([^\s]+)/g)].at(-1)?.[1] ?? null;

say({ event: 'init', conversation_id: CID, init: { model: 'gemini-4-hydrogen-medium', cwd: process.cwd(), tools: [] } });
say({ event: 'step_update', step_update: { conversation_id: CID, step_index: 0, state: 'DONE', step_type: 'user_input' } });

const retry = (i) =>
  say({ event: 'step_update', step_update: { conversation_id: CID, step_index: i, state: 'DONE', step_type: 'error_message', duration_seconds: 0 } });
const giveUp = (i) => say({ event: 'step_update', step_update: { conversation_id: CID, step_index: i, state: 'DONE', step_type: 'error_message' } });

if (mode === 'hang-with-result') {
  retry(1);
  giveUp(2);
  process.on('SIGINT', () => {
    say({ event: 'result', result: { conversation_id: CID, status: 'ERROR', response: '', error: 'agent executor error: request failed', num_turns: 1 } });
    process.exit(1);
  });
  setInterval(() => {}, 60_000);
} else if (mode === 'hang-with-child') {
  // Spawns both an in-group child and a detached tool shell under agy that ignore SIGINT; Stop must kill both.
  const child = spawn('/bin/sh', ['-c', 'trap "" INT; sleep 300'], { stdio: 'ignore' });
  const shell = spawn('/bin/sh', ['-c', 'trap "" INT; sleep 300'], { detached: true, stdio: 'ignore' });
  if (pidFile && child.pid && shell.pid) writeFileSync(pidFile, `${child.pid} ${shell.pid}`);
  retry(1);
  giveUp(2);
  process.on('SIGINT', () => {
    // agy itself exits on SIGINT while its child in the same group keeps running until SIGKILL.
    process.exit(130);
  });
  setInterval(() => {}, 60_000);
} else if (mode === 'hang-with-leftover') {
  // Runs a command through recordGroup that leaves a detached background process, then gives up and hangs.
  if (groupsFile && process.env.POSTBOX_AGY_GROUPS) writeFileSync(groupsFile, process.env.POSTBOX_AGY_GROUPS);
  const cmd = pidFile ? `nohup sleep 300 > /dev/null 2>&1 & echo $! > '${pidFile}'` : 'nohup sleep 300 > /dev/null 2>&1 &';
  const tool = (state, more = {}) =>
    say({
      event: 'step_update',
      step_update: {
        conversation_id: CID,
        step_index: 1,
        state,
        step_type: 'tool',
        tool_name: 'run_command',
        tool_info: { name: 'run_command', parameters: { CommandLine: cmd }, ...more },
      },
    });
  tool('ACTIVE');
  const call = { conversationId: CID, stepIdx: 1, toolCall: { name: 'run_command', args: { CommandLine: cmd } } };
  const { overwrite } = recordGroup({ decision: 'allow' }, call, { ...process.env, SHELL: '/bin/sh' });
  const shell = spawn('/bin/sh', ['-c', overwrite?.CommandLine ?? cmd], { detached: true, stdio: 'ignore' });
  shell.on('exit', (code) => {
    tool('DONE', { output: `Command exited with code ${code}.` });
    retry(2);
    giveUp(3);
  });
  process.on('SIGINT', () => process.exit(130));
  setInterval(() => {}, 60_000);
} else if (mode === 'giveup-exit') {
  retry(1);
  giveUp(2);
  say({ event: 'result', result: { conversation_id: CID, status: 'ERROR', response: '', error: 'agent executor error: gave up', num_turns: 1 } });
  process.exit(1);
} else if (mode === 'slow-retry') {
  retry(1);
  setTimeout(() => {
    retry(2);
    setTimeout(() => {
      say({
        event: 'step_update',
        step_update: { conversation_id: CID, step_index: 3, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Recovered.' },
      });
      say({ event: 'result', result: { conversation_id: CID, status: 'SUCCESS', response: 'Recovered.', num_turns: 1 } });
      process.exit(0);
    }, 300);
  }, 300);
} else if (mode === 'continue-after') {
  giveUp(1);
  setTimeout(() => {
    say({ event: 'step_update', step_update: { conversation_id: CID, step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Continued.' } });
    setTimeout(() => {
      say({ event: 'result', result: { conversation_id: CID, status: 'SUCCESS', response: 'Continued.', num_turns: 1 } });
      process.exit(0);
    }, 300);
  }, 40);
} else {
  retry(1);
  giveUp(2);
  process.on('SIGINT', () => process.exit(130));
  setInterval(() => {}, 60_000);
}
