// How much of the person’s own Claude Code setup an agent loads (#57, #2346), as its persona’s usesHostSetup holds it:
// - 'lean': all they set up on the computer it runs on (CLAUDE.md, permission rules, hooks, skills, plugins and MCP servers), and
//   none of what claude.ai adds to it: its plugins, its skills and its connectors. Every request of every turn carries
//   what an agent loads, and those were 11,000 of the 55,000 tokens an agent started with. A new agent’s.
// - true: that too, as in their terminal. An agent’s from before 'lean'.
// - false: none of it, only the project’s. Isolated.
// A backend other than Claude Code has no 'lean', and reads it as true. Pure, so the page and a host read it as the
// server does.

/** @typedef {boolean | 'lean'} ClaudeSetup */

export const LEAN = 'lean';

/** A stored choice, with the one for an agent from before it was asked. @param {{ usesHostSetup?: unknown } | null | undefined} persona @returns {ClaudeSetup} */
export const setupChoice = (persona) => (persona?.usesHostSetup === false || persona?.usesHostSetup === LEAN ? persona.usesHostSetup : true);

/** What Claude Code’s settings take to leave out what claude.ai adds (code.claude.com/docs/en/settings, checked 15 December 2026). */
export const WITHOUT_CLAUDE_AI = Object.freeze({ syncClaudeAiPlugins: false, syncClaudeAiSkills: false, disableClaudeAiConnectors: true });
