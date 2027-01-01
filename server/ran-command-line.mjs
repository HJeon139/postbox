// A `!command` the person ran, as a line an agent reads (item-lines.mjs).

import { clipText } from './helpers.mjs';

const COMMAND_CONTEXT = 4000;

/** A `!command` the person ran (#67), with its output, as describeItem gives it. @param {any} i */
export function commandLine(i) {
  const out = String(i.text ?? '');
  const tail = out.length > COMMAND_CONTEXT ? `…${out.slice(-COMMAND_CONTEXT)}` : out;
  const ran = `The person ran \`${clipText(String(i.command), 500)}\` in ${i.cwd} (${commandEnd(i)}).`;
  if (!tail.trim()) return `${ran} No output.`;
  const which = i.cut || tail !== out ? ', the end of it' : '';
  return `${ran} Output${which}:\n\`\`\`\n${tail}\n\`\`\``;
}

/** How a `!command` stands: still running, stopped, never started, or exited with its code or signal. @param {any} i */
function commandEnd(i) {
  if (i.status === 'running') return 'it’s still running';
  if (i.status === 'stopped') return 'they stopped it';
  if (i.error) return `it couldn’t start: ${i.error}`;
  return `it exited with ${i.exitCode ?? i.signal}`;
}
