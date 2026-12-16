// What an agent takes from your own Claude Code, Kiro or Codex setup (#57), in the new-agent sheet and the persona
// editor. Claude Code’s has three choices (#2346, shared/claude-setup.mjs); the others’ are on or off. Moved out of
// sheets.mjs.

import { LEAN, setupChoice } from '/shared/claude-setup.mjs';

import { checkField } from './check-field.mjs';
import { h, icon } from './dom.mjs';

/** Claude Code’s choices: the option’s value, what’s stored, its name and its help. @type {[string, boolean | 'lean', string, string][]} */
const CHOICES = [
  [
    LEAN,
    LEAN,
    'Without claude.ai’s plugins and connectors',
    'Your CLAUDE.md, permission rules, skills, plugins and MCP servers on the computer it runs on. What your claude.ai account adds stays out, so each request is smaller and your quota lasts longer.',
  ],
  ['all', true, 'Everything, as in your terminal', 'All of that, and the plugins, skills and connectors from your claude.ai account.'],
  ['none', false, 'Nothing of yours', 'Only the project’s settings and the folder’s local file, where Always allow saves.'],
];

/** @param {any} st  the sheet’s draft @param {() => void} paint @param {{ idp: string }} opts  idp prefixes element ids */
export function setupField(st, paint, { idp }) {
  if (st.backend === 'kiro-cli' || st.backend === 'codex') return onOrOff(st, paint, `${idp}-setup`);
  const now = CHOICES.find(([, stored]) => stored === setupChoice(st)) ?? CHOICES[0];
  return h(
    'div.field.span',
    h('label.label', { for: `${idp}-setup` }, 'Your Claude Code setup'),
    h(
      'div.select-wrap',
      h(
        'select.select',
        {
          id: `${idp}-setup`,
          'aria-describedby': `${idp}-setup-help`,
          onchange: (/** @type {any} */ e) => {
            st.usesHostSetup = CHOICES.find(([value]) => value === e.target.value)?.[1];
            paint();
          },
        },
        CHOICES.map(([value, , name]) => h('option', { value, selected: value === now[0] }, name)),
      ),
      icon('down'),
    ),
    h('span.help', { id: `${idp}-setup-help` }, now[3]),
  );
}

/** Kiro’s and Codex’s, on or off. @param {any} st @param {() => void} paint @param {string} id */
const onOrOff = (st, paint, id) =>
  checkField({
    id,
    label: st.backend === 'kiro-cli' ? 'Uses your Kiro setup' : 'Uses your Codex setup',
    help:
      st.backend === 'kiro-cli'
        ? 'Your steering, skills, settings, permissions and MCP servers, as in your terminal. Off, it loads only the folder’s .kiro and Postbox’s server.'
        : 'Uses your local Codex sign-in, models, instructions and configuration. Off is not available: app-server uses the same Codex home for authentication.',
    on: st.usesHostSetup !== false,
    onToggle: (on) => {
      st.usesHostSetup = on;
      paint();
    },
  });
