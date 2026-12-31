// What Postbox tells an Antigravity agent, and the person, about the calls agy refuses headless when the PreToolUse
// hook isn’t running (server/adapters/antigravity-cli.mjs, “Permissions”).

import { cutText } from '../../shared/text-parts.mjs';
import { promptTooLong } from './arg-prompt.mjs';

export { FELL_BACK } from '../../shared/agy-fell-back.mjs';

export const clip = (s, n) => {
  const t = String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? `${cutText(t, n - 1)}…` : t;
};

// A live turn (agy 1.4.5) had a command refused as “user denied permission to run command”. Nobody was asked, so
// the agent is told what a refusal means here, and that agy ends the turn at one, before any reply.
export const HEADLESS_NOTE =
  '## Refused tool calls\n\nPostbox runs you headless, so Antigravity can’t ask the person to approve a tool call: one that would need approval is refused, and Antigravity reports it as “user denied permission”. The person didn’t see or decline it. A refusal ends your turn there, before you can reply, so don’t make a call that needs approval when you can do without it. If one is refused, say next turn which call it was and that your permissions in Postbox didn’t allow it.';

// In the Gemini room UAT rerun, an agent looking for a plan ran `ls -la` in its folder twice: refused, and each time
// its turn ended with no reply. agy’s file tools read its folders without asking (every read_file in that run went
// through), so it’s pointed at them. Run everything allows commands, so it isn’t told this.
export const LOOKING_NOTE =
  '## Looking at files\n\nUse list_dir, find_by_name, grep_search and view_file to look at files: in your folders they don’t need approval. Don’t use run_command to look around (ls, find, cat): a command needs approval here, so it’s refused, and your turn ends with nothing said. What another agent wrote or showed in a block is in your history and read_conversation, and read_message { id } gives one item in full: it isn’t on disk.';

// With the PreToolUse hook running (#370), nothing is refused for want of asking: a call agy would ask about shows the
// person a card, and waits for their answer. HEADLESS_NOTE and LOOKING_NOTE told agents every such call was refused, so
// they stopped running commands at all (the Agent research room, 26 October).
export const HOOK_NOTE =
  '## Calls that need approval\n\nA command, a web search or fetch, a tool of another MCP server, or a file outside your folders may ask the person through a card in Postbox, and then your call waits for their answer. If they don’t allow it, the call fails with their reason: carry on without it, and don’t try it another way. To look at files in your folders, list_dir, find_by_name, grep_search and view_file need no approval. What another agent wrote or showed in a block is in your history and read_conversation, and read_message { id } gives one item in full: it isn’t on disk.';

// In Auto, agy’s own auto mode decides, and headless it refuses what it would ask about (#2502,
// https://antigravity.google/docs/cli/headless). Nobody sees a card.
export const AUTO_NOTE =
  '## Calls that need approval\n\nAntigravity’s own Auto mode decides each tool call: commands run in its sandbox, and it reviews one that would leave it. Postbox runs you headless, so a call Auto would ask the person about is refused instead, and the person isn’t asked. If one is refused, say which call it was, carry on without it, and don’t try it another way. What another agent wrote or showed in a block is in your history and read_conversation, and read_message { id } gives one item in full: it isn’t on disk.';

/**
 * What the rules file says about approval, by how agy runs: in Run everything, nothing is asked; in Auto with the hook,
 * agy’s own Auto decides (AUTO_NOTE); with the hook in Ask me and Accept edits, calls ask through a card (HOOK_NOTE);
 * without the hook (agy before 1.4.7), headless agy refuses them.
 * @param {string | undefined} mode  the persona’s permission mode @param {boolean} hooked  the PreToolUse hook runs this turn
 */
export function approvalNote(mode, hooked) {
  if (mode === 'bypass') return '';
  if (!hooked) return `${HEADLESS_NOTE}\n\n${LOOKING_NOTE}`;
  return mode === 'auto' ? AUTO_NOTE : HOOK_NOTE;
}

/** What Postbox tells the agent when agy ended its turn at a refused call. */
export const refusalFollowUp = (label) =>
  `[Postbox] Antigravity refused your last call (${clip(label, 120)}) and ended your turn before you replied. Nobody was asked: Postbox runs you headless. In a sentence, tell the person which call was refused, that your permission mode in Postbox didn’t allow it, and that Run everything would, then carry on without it. Don’t try it again another way.`;

// A refused step says what the mode refuses and what would allow it: when agy runs without the PreToolUse hook (#370),
// and in Auto, where Postbox can’t tell which mode agy ran in (#2502, #2889).
const MODE_REFUSES = {
  ask: 'In Ask me, it refuses every edit and command it would ask about.',
  acceptEdits: 'In Accept edits, it refuses every command it would ask about.',
};
const ASKS = 'Antigravity asks before this, and can’t ask you from Postbox, so it was refused.';
// Auto was asked for. agy falls back from it when it can’t use it (FELL_BACK), and says so on stderr; without that line
// Postbox can’t tell which mode agy ran in, so it names no cause.
const AUTO_UNKNOWN =
  'Antigravity refused this call in the mode it ran in, and can’t ask you from Postbox. Postbox asked agy for Auto, but can’t tell which mode it ran in. Run everything allows it.';
const AUTO_FELL_BACK =
  'Antigravity refused this call, and can’t ask you from Postbox. Auto was asked for, but agy couldn’t use it on this computer and went on in its default mode (agy’s output says why, such as a sandbox the host doesn’t allow: #2888). Run everything allows it.';

/**
 * @param {string | undefined} mode the persona’s permission mode
 * @param {boolean} [fellBack] agy said it couldn’t use Auto and went on in its default mode (FELL_BACK)
 */
export const refusalOf = (mode = 'auto', fellBack = false) => {
  if (mode === 'ask' || mode === 'acceptEdits') return `${ASKS} ${MODE_REFUSES[mode]} Run everything allows it.`;
  return fellBack ? AUTO_FELL_BACK : AUTO_UNKNOWN;
};

/**
 * Why agy couldn’t start, for the person. agy takes a prompt only as --print=…, one argument, and how long that can be
 * differs by operating system (#362, arg-prompt.mjs), so a turn is always tried and E2BIG is the answer.
 * @param {any} e the spawn’s error @param {string} prompt @param {string} bin
 */
export function agyStartError(e, prompt, bin) {
  if (e.code === 'E2BIG') return new Error(promptTooLong(prompt, 'the Antigravity CLI'), { cause: e });
  if (e.code === 'ENOENT') return new Error('The Antigravity CLI isn’t installed, or isn’t on the PATH. Install it, or set POSTBOX_AGY_BIN.');
  return new Error(`Couldn’t start the Antigravity CLI (${bin}): ${e.message}`);
}
