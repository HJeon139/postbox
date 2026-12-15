// What an agent takes from your own Claude Code, Kiro or Codex setup (#57), in the new-agent sheet and the persona
// editor. Moved out of sheets.mjs.

import { checkField } from './check-field.mjs';

/** @param {any} st  the sheet’s draft @param {() => void} paint @param {{ idp: string }} opts  idp prefixes element ids */
export const setupField = (st, paint, { idp }) =>
  checkField({
    id: `${idp}-setup`,
    label: st.backend === 'kiro-cli' ? 'Uses your Kiro setup' : st.backend === 'codex' ? 'Uses your Codex setup' : 'Uses your Claude Code setup',
    help:
      st.backend === 'kiro-cli'
        ? 'Your steering, skills, settings, permissions and MCP servers, as in your terminal. Off, it loads only the folder’s .kiro and Postbox’s server.'
        : st.backend === 'codex'
          ? 'Uses your local Codex sign-in, models, instructions and configuration. Off is not available: app-server uses the same Codex home for authentication.'
          : 'Your skills, commands, plugins and permission rules, as in your terminal. Off, it uses only the project’s settings and the folder’s local file, where Always allow saves.',
    on: st.usesHostSetup !== false,
    onToggle: (on) => {
      st.usesHostSetup = on;
      paint();
    },
  });
