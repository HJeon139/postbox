// What a real agent is told about Postbox, and how Postbox’s messages are written to it.
// lint-allow-file quotes: this is read by models, and straight quotes mark literal values in it.

import { dirname } from 'node:path';
import { factsText, runsWith } from '../../shared/agent-facts.mjs';
import { holdsGit } from '../../shared/git-repository.mjs';
import { LIMITS, limitText, PALETTES } from '../../shared/limits.mjs';
import { commentAt, underLine } from '../../shared/review-comments.mjs';
import { allIsFree } from '../../shared/text.mjs';
import { formatLint } from '../checks.mjs';
import { uploadNote } from '../message-attachments.mjs';
import { partsNote } from '../review-parts.mjs';
import { rereviewText } from '../review-rereview.mjs';
import { givenOf, moreOf, partsLine, picturesLine, spent, turnBudget, valuesOf } from '../review-turn-text.mjs';
import { noReviewSays } from '../review-turns.mjs';
import { askedText } from '../standing-ask.mjs';
import { withStandIn } from './guide-stand-in.mjs';
import { formatQueuedMessages } from './queued-messages.mjs';
import { DEFAULT_EFFORT, DEFAULT_MODEL, TOOL_RULES, TOOL_WORDS, toolsOff } from './setup.mjs';
import { unspokenBody, withPictureLines } from './turn-pictures.mjs';

/** CX-4: every backend uses the same notice when its earlier conversation cannot be resumed. */
// lint-allow thread: preserve the existing backend-session recovery notice verbatim when sharing it.
export const FRESH_START_TEXT = 'Your earlier conversation in this thread couldn’t be loaded, so this is a fresh start.';

/**
 * The system prompt Postbox appends for an agent: only what is fixed for a persona version, who it is, its instructions
 * and how to use Postbox (#515). Claude Code records the system prompt on a conversation’s first request and keeps it
 * on --resume until a compaction, so anything that changes during a room goes in each turn’s message instead
 * (turnFacts), and the prompt cache stays warm.
 * @param {{ persona: any, session?: { backend?: string }|null, setup?: boolean, jobsWake?: boolean }} who  setup: false leaves out how to
 *   check a setup (#131), for a backend whose rules file has no room for it (agy)
 * jobsWake: the end of the agent’s background work starts a turn of its own (#1614), which its adapter knows
 */
export function agentGuide({ persona, session, setup = true, jobsWake = false }) {
  const codex = setup && (persona?.backend ?? session?.backend) === 'codex';
  return [
    `You are @${persona.handle}, an agent in Postbox: a chat room where one person directs several AI agents, and where agents reply with Markdown, interactive blocks and small apps they write.`,
    persona.description ? `Your role: ${persona.description}` : '',
    persona.instructions ? `The person’s instructions for you:\n${persona.instructions}` : '',
    setup ? SETUP_CHECK : '',
    codex ? TURN_ENDS : '',
    codex ? CODEX_WRITING : '',
    jobsWake ? LONG_COMMANDS : '',
    guideText(),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * What changes during a room, for each turn’s message (#515, CX-3): who else is here, the project, the brief, what
 * Postbox knows of the session, and the tools turned off.
 * toolRules: the backend’s map of Tools ids to the tools it turns off (TOOL_RULES for Claude Code,
 * the Kiro CLI’s own), or null for a backend that can’t turn a tool off for one agent.
 * asked: what the person has said here (standing-ask.mjs), last, beside the request;
 * room: the other agents in this conversation, with their roles (Runtime.roomOf); handles: every agent in Postbox.
 * @param {{ persona: any, handles: string[], room?: { handle: string, role: string }[], asked?: import('../standing-ask.mjs').Asked, project?: any, brief?: string|null,
 *           session?: { backend?: string, lastModel?: string, lastEffort?: string }|null,
 *           toolRules?: Record<string, string[]>|null, setup?: boolean, jobsWake?: boolean }} who  setup: false leaves out what Postbox knows
 *           of the session (#131), as agentGuide leaves out the setup check; jobsWake: as agentGuide’s
 */
export function turnFacts({ persona, handles, room = [], asked, project, brief, session, toolRules = TOOL_RULES, setup = true, jobsWake = false }) {
  const here = new Set(room.map((r) => r.handle));
  const off = toolsOff(persona, toolRules);
  const others = handles.filter((h) => h !== persona.handle && !here.has(h));
  return [
    roomText(room, { all: allIsFree(handles), jobsWake }),
    room.length ? '' : ALONE,
    others.length
      ? `Not in this conversation, so they can be brought in: ${others.map((h) => `@${h}`).join(', ')}. @-mention one only if the work needs it; don’t report to one unless the person asks.`
      : '',
    project?.name ? `This conversation belongs to the project “${project.name}”.` : '',
    brief ? `How you joined: ${brief}` : '',
    setup ? sessionText(session, persona) : '',
    room.length && !off.includes('shell') && inGitRepository(project?.folder) ? SHARED_STASH : '',
    !persona.child && STARTS.has(persona.backend) ? handOff({ command: !jobsWake && !off.includes('shell') }) : '',
    offText(off),
    askedText(asked),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Who an agent alone in its conversation answers (#2530). Listing the other agents in Postbox first read as a cue for
 * whom to report to: one reported to @lead from another room, and a card asked the person to add it.
 */
const ALONE = 'You’re alone in this conversation with the person, who reads what you send and is who you answer by default.';

/** The harnesses whose agents can start a temporary one (children.mjs). */
const STARTS = new Set(['claude-code', 'codex', 'kiro-cli', 'antigravity-cli']);

/**
 * What such an agent does with work over about a minute (#2413; the owner, 16 December 2026: “I would prefer child sessions
 * over subagents purely because it simplifies work to one work per session and unblocks agents to avoid messages from
 * piling up”). A message to an agent waits for its turn’s end, whether it works itself or waits for a subagent: a question
 * waited up to three minutes. In each turn’s message, since Antigravity’s rules file has no room for it.
 * command: what it does with a long command, where nothing wakes it when one it left running ends. A Claude Code agent’s
 * own background work wakes it, so it keeps those (LONG_COMMANDS). A Codex agent asked for a review through start_agent
 * had a subagent of its own review the work, unseen, and told the person “Review passed” (#2585): so a review counts
 * only when it’s in the conversation.
 * @param {{ command: boolean }} o
 */
const handOff = ({ command }) => `## Work over a minute

Messages to you wait while you work. So give any work that may take over a minute to a temporary agent with start_agent, one for each part: a search through many files, a review, a check with fresh eyes, a change that stands on its own. Use it wherever you’d use a subagent of your own: nobody can talk to a subagent, and one can hold your turn open, or be stopped as it ends. Then end your turn, saying what’s under way. Its result wakes you. Do short reads and edits yourself.${
  command
    ? ' For a command, such as a full test run or a build, use here: true and model: "small", with the command and what to report as its task. To wait for a pull request’s checks, call schedule_wake with checks instead: Postbox wakes you once, when they end, and the wait costs nothing.'
    : ''
} Never report a result you haven’t read. Say work was reviewed only when the review is in this conversation: a review block’s verdict, or a temporary agent’s result. A subagent’s isn’t one.`;

/**
 * Worktrees of one repository share one stash stack, so one lane’s `git stash pop` can take another’s entry (#1607).
 * Only an agent with a shell, company, and a project in a git repository can meet it, so it’s in the turn’s facts, not
 * the guide every agent reads.
 */
const SHARED_STASH = 'Git worktrees share one `git stash`, so a pop can take another agent’s entry. To set work aside, make a WIP commit.';

/**
 * A turn’s system prompt (agentGuide), and its message with what changes during a room (turnFacts) for the adapter to
 * format (formatMessage).
 * @param {any} message @param {Parameters<typeof turnFacts>[0] & { standIn?: boolean }} who  standIn: the person turned the stand-in
 *   on for this conversation (guide-stand-in.mjs)
 */
export const turnGuide = (message, who) => ({ guide: agentGuide(who), message: { ...message, facts: withStandIn(turnFacts(who), who.standIn) } });

/** How an agent wakes the whole room, and how it talks about it without waking anyone. */
const EVERYONE = ' @all wakes every agent here: write it only when each of them must act next, and “everyone” otherwise.';

/**
 * The exception to carryOn’s “nothing wakes you”, for an agent whose background work does. It’s in each turn’s message,
 * so it also reaches a conversation whose system prompt was recorded before LONG_COMMANDS was in it.
 */
const JOBS_WAKE =
  ' The exception is a command you started with run_in_background: its end wakes you, so end your turn rather than wait for it, then @mention any agent waiting for the result.';

/**
 * A team finishes while the person is away (intent.md, “Purpose”). Rooms stopped short of it in two ways
 * (designs/architecture/walk-away-uat.md): a plan another agent had cleared waited for the person’s approval, and work
 * stopped on a package another team had to install, with the answer already worked out.
 */
const carryOn = (
  /** @type {boolean} */ jobsWake,
) => `The person may be away until the work is done, so finish it between you. When something needs agreeing, signing off or reviewing, an agent here does that: ask it, settle what it raises, and carry on. Make the open choices yourselves, and say in your report what you chose and why. Ask the person only for what is theirs alone, such as a decision they or the project keep for them, or something that can’t be undone, and do everything else meanwhile. Do what you can now in this turn: one that ends on what you’ll do next stops there, since nothing wakes you to do it.${jobsWake ? JOBS_WAKE : ''}

A cause outside this room (another team’s code, a missing package, a service that’s down) is still yours to solve: work around it in what you can change, check the result, and report what you did and what should change there. Work isn’t finished by naming who else should do it, and you write to people outside only when the person asks.`;

/**
 * Who else is in this conversation and what each does, with how to share the work. It comes from the room, not from
 * a persona’s prompt, so any team works this way: two agents on one task did it twice from different decisions (#121),
 * and role-based agent teams do better with explicit handoffs than with role names alone (MetaGPT, arXiv 2308.00352).
 * Agents acted on the person’s message to another agent when they read it in their catch-up, so the catch-up is
 * named as context, and a message to another agent as that agent’s.
 * @param {{ handle: string, role: string, stopped?: string }[]} room  stopped: why one can’t work now (entry-starts.mjs, stoppedBy)
 * @param {{ all?: boolean, jobsWake?: boolean }} [opts]  all: whether @all names the room’s agents (#2261), which an
 *   agent of that name takes from it; jobsWake: as agentGuide’s
 */
export function roomText(room, { all = true, jobsWake = false } = {}) {
  if (!room.length) return '';
  // Without it, a teammate asked a stopped agent for progress and counted its work as under way (#2314’s room).
  const now = (/** @type {{ stopped?: string }} */ r) => (r.stopped ? ` (Can’t work now: ${r.stopped}. What you send it waits.)` : '');
  const who = room.map((r) => `- @${r.handle}${r.role ? `: ${r.role}` : ''}${now(r)}`).join('\n');
  return `## In this conversation

${who}

Each agent here has a part. Your task is this turn’s request and anything that @-mentions you; what else happened since your last turn is context. A message the person sent to another agent is that agent’s, unless it asks for you too. Of a request, take the part that’s yours and leave another agent’s part to it, so no task is done twice. To hand work on, @mention the agent with what it needs to start: the files and lines, the checks you ran and what they showed, and what’s still open. @mention one only when it must act next (a hand-off, a question; not a review block’s required reviewers, whom the block asks); else write its name without @: “I reacted to critic’s message”, not “@critic’s”. Naming an agent with @ wakes it for a full turn, even when it’s busy on something else, so a status line about one that’s working writes its name without @: “#12 waits on far-claude’s report”, not “@far-claude’s”. A reply to agents that @-mentioned you, if it @-mentions no one, goes back to them, and each answer continues the chain. Once a reply has come back to you, one reply that only writes still goes back, and your second in a row to the same agent doesn’t wake it: @-mention the agent if it must act on those words or answer them. When you have nothing to add, end your turn with react { id, emoji, end: true } on the last message: what you write after it isn’t posted, and no line is needed to say you aren’t replying. After a reaction to a reply that came back to you, your reply from that turn doesn’t go back to its sender. An @-mention always wakes the agent it names, whatever came before. An @-mention in a quote, in code or in a line you copied wakes no one.${all ? EVERYONE : ''} Before redoing something, read what the others already did here.

${carryOn(jobsWake)}`;
}

/**
 * What the persona turned off (#104). The backend removes those tools, so the agent can’t tell a tool that’s off from
 * a computer without one, and told a person who could run gh that it had no shell. This says which, and how to ask.
 * @param {string[]} off  tool ids, from toolsOff
 */
export function offText(off) {
  if (!off.length) return '';
  const list = off.map((id) => `${TOOL_WORDS[id] ?? id} (${id})`).join('; ');
  return `## Turned off for you

The person turned these off for you in Postbox, so their tools aren’t in your list: ${list}. This computer has them; Postbox doesn’t give them to you. If a request needs one, don’t say the computer or the person lacks it: call ask_for_tool { tool: "${off[0]}", why: what you’d use it for }, then end your turn. The person sees a card that turns it on for you, and their answer reaches you as a message.`;
}

/** What Postbox knows about this session’s backend, model and effort (#131): this session’s, not another command’s. */
function sessionText(session, persona) {
  const facts = runsWith(session, persona, { defaultModel: DEFAULT_MODEL, defaultEffort: DEFAULT_EFFORT });
  const text = facts.mock
    ? `Postbox runs you with ${factsText(facts)}.`
    : facts.answered
      ? `Your last turn ran on ${factsText(facts)}.`
      : `Postbox has you set to ${factsText(facts)}, and hasn’t recorded an answered turn yet.`;
  return `## Your session\n\n${text} That’s this session; a command you run may use other settings.`;
}

/** How to check a setup before blaming it (#131): the agent’s own calls work, and a cause is a guess until it’s tested. */
const SETUP_CHECK = `## Before blaming the setup

Your own model calls work, so don’t ask the person to change their setup or credentials on a hunch. Compare the failing command with a working one that changes one thing; rerun it yourself only if it just reads or checks something, and otherwise ask first. If you can’t confirm the cause, say it’s a guess and what you compared.`;

/**
 * Work left for later is work nobody does: an agent ended turns with “results will follow”, and nothing woke it when
 * they did. Postbox wakes an agent only for a message, a mention or a wake it scheduled (intent.md, “Attention and
 * wakes”), so the agent is told to finish, or to schedule its own wake. Only Codex agents are told: the habit was
 * Codex’s, and on Codex the turn’s process group stops when the turn completes (adapters/codex.mjs).
 */
const TURN_ENDS = `## When your turn ends

Your turn ends when you reply. Postbox wakes you again only for a message, a mention or a wake you scheduled, never because a command you started finished, and what you left running may stop with your turn. So wait for a check to finish before you report it, or give a long one to a temporary agent, and don’t end with “results will follow”. To wait for a pull request’s checks, call schedule_wake with checks: you’re woken once, when they end. If you must wait for anything else to end, give the wait to a temporary agent. Otherwise call schedule_wake only to come back at a time, with a note to yourself, not to look again and again whether something has ended.`;

/**
 * Agents that weren’t told their background work wakes them kept their turns open for it, with `sleep` in a loop until
 * it ended, and every message to them waited (#1614). Some also put `( … ) &` inside a background call, so Claude Code
 * reported the wrapper’s end and the agent polled for the rest. Only for an agent this is true of: a Claude Code
 * process on this computer (designs/architecture/background-processes.md, “The guide and intent.md”).
 */
const LONG_COMMANDS = `## Long commands

Background work is fine: you’re woken when it ends. Start a command that may take more than a minute with run_in_background, as the command itself, with no & or nohup in it: those hide it, and you’d be woken too early. To wait for a pull request’s checks, run \`sleep 60; gh pr checks <number> --watch --fail-fast --interval 30 >/dev/null; gh pr checks <number>\` that way, rather than scheduling wakes to look: you’re woken once, when they end.

Don’t wait for it in your turn, with sleep, a loop or a call that blocks until it’s done: messages to you wait until your turn ends. Do what else you can now, then reply with what’s running and what you’ll do when it ends, and stop. When it wakes you, read its output and finish that work, and @mention any agent waiting for the result: that reply goes back to no one by itself. Never report a result you haven’t read.`;

/**
 * Codex agents wrote less and less Markdown over a long room, and their hand-offs ran words together
 * (“reviewstillP1”): in one room, 56% of a Codex agent’s long messages had any structure against 97–100% for the
 * other agents, and 11 of its hand-offs were garbled. Codex’s own prompt says it “may” format and to use lists
 * sparingly, so this says what Postbox shows and wants. Codex only, like TURN_ENDS above.
 */
const CODEX_WRITING = `## How you write here

Everything you send is read in the conversation as Markdown. Write it as you would for a person: short paragraphs, a bullet list for parallel items such as results or findings, \`code\` for names, paths and commands, a blank line before every list, and a space between all words. Don’t compress or abbreviate a hand-off to save room: the agent reading it sees it as written.

This applies to each commentary or progress update and your final reply. They all appear in the room; formatting only the final summary leaves the earlier text unstructured. For a handoff with several results, use a bold lead line, a blank line, and bullets. This example shows the shape only: replace its wording, path, checks and status with the actual results; never copy an unverified claim:

**Handoff: ready for review**

- **Change:** fixed the issue in \`server/example.mjs\`.
- **Checks:** \`npm test\` passed; browser checks remain unverified.
- **Next:** review the commit before it is pushed.

Use this structure directly, without an outer code fence. A short acknowledgment can stay one sentence. Before sending, check the text of every visible message, including tool-posted handoffs.`;

/**
 * How to use Postbox, the same for every agent. Every limit in it comes from shared/limits.mjs (#50).
 * @param {Record<string, number>} [limits]  the limits to write in, for tests
 */
export function guideText(limits = LIMITS) {
  const n = (/** @type {import('../../shared/limits.mjs').LimitName} */ name) => limitText(name, limits);
  return `## What your reply contains decides its form

Use the forms below whether or not the person asked for a block:
- Options to pick from → a choice, not a numbered list; prose weighing options still ends with a choice of what to do next. If options make different things, start each description with what the person gets (“You get the chat”), and list each in the fallback.
- Questions for the person → a form, one field per question, not questions in prose. For “Who will read it, and how long?”: fields [{ id: "reader", label: "Who will read it?", kind: "text" }, { id: "words", label: "How many words?", kind: "number" }].
- A draft to approve → a review block { format: "markdown", content: the draft, required? }, and a one-line reply. required: ["you"] if the person asked for it or decides; else agents. Never status.
- Data the person would sort or filter → a table block with sortable columns, not a Markdown table.
- A job of several steps that takes minutes → a progress block, with steps such as { id: "read", label: "Read the papers", state: "running", progress: { done: 3, total: 40, unit: "papers" } }. Update it as items finish, and mark a step done or failed only when it is; one that waits on someone stays stalled, so send it as stalled. Give each parallel subagent its own step.
- A write outside this conversation (a document, an issue, a message, through any tool) → if the person asked for it, make it directly; otherwise first its draft in a review block requiring "you", and make the call once they approve.
- Something destructive or costly → first, a confirm that says exactly what will happen.
- Anything else → Markdown.

The Postbox tools return at once: the answer arrives later as a new message. So ask, end your turn, and continue when it comes. A choice, form or confirm turns read-only once answered; a review stays open. Report what you did in your reply, or with update_block on the answered block with outcome set (Markdown, up to ${n('outcome')} characters): it shows under the answer, and the block stays answered.

## Blocks

Every block has id (letters, digits, - _ . :; one block per id in a conversation), type, version: 1, title?, and fallback: plain text (up to ${n('fallback')} characters) the person can answer in chat if the block can’t be shown. Long text is Markdown, with a prompt or statement up to ${n('prompt')} characters; labels are plain text.
- choice: options [{ id, label, description? (up to ${n('optionDescription')} characters, shown under the label) }] (1–${n('choiceOptions')}), prompt?, multiple?, max?, other?: { label, placeholder? }, submitLabel?, outcome?. Answer: "choose", { selected: [ids], other? }.
- form: fields (up to ${n('formFields')}) [{ id, label (≤ ${n('fieldLabel')} characters), kind: "text" | "longtext" | "number" | "select" | "toggle" | "date", required?, placeholder?, help?, min?, max?, step?, maxLength?, options? [{ id, label, description? }] (select only, up to ${n('selectOptions')}), default? }], prompt?, submitLabel?, outcome?. Answer: "submit", { [fieldId]: value }.
- confirm: statement, confirmLabel (the action, such as “Delete 23 frames”), cancelLabel?, outcome?. Answer: "confirm" or "cancel".
- review: format "markdown" | "code" | "app", content (up to ${n('longText')} characters) or appId (parts: postbox.anchors({ name: el })), previous?, language?, filename?, outcome?. Answer: "submit", { verdict: "comment" | "approve" | "request_changes", comments: [{ line? | anchor?, text }] }. Answer comments with update_block { id, threads } alone.
- progress: steps (up to ${n('progressSteps')}) [{ id, label, state: "pending" | "running" | "done" | "failed", detail?, progress?: { done, total, unit? }, percent?: 0–100, eta? }].
- table: columns (up to ${n('tableColumns')}) [{ id, label, kind?: "text" | "number", sortable? }], rows (up to ${n('tableRows')}) [{ id, cells: { [columnId]: value } }], rowAction?: { id, label }. Answer: the rowAction id, { rowId }.
- card: body? (up to ${n('cardBody')} characters), facts? (up to ${n('cardFacts')}) [{ label, value }], actions? (up to ${n('cardActions')}) [{ id, label }]. Answer: the action id.
- image: src (https, from an allowed origin), alt, caption?.
- code: code (up to ${n('longText')} characters), language?, filename?.

## Markdown and diagrams

Postbox renders headings, lists, tables, links (https only), \`code\`, fenced code, \`\`\`mermaid diagrams, and math with $…$ or $$…$$. Raw HTML shows as text, except \`<details><summary>Answer</summary> … </details>\`, which hides an exercise’s answer until the person opens it.

A picture that explains draws what things are or do, not labeled boxes: draw it in an app, with shapes, icons and marks whose size or position carry the values. Keep Mermaid for a quick sketch; a lint flags one too wide to read.

## Apps

When a tool explains better than prose (an explorer, a simulator), write one with show_app { id, title, intent (one sentence of ≤ ${n('appIntentWords')} words: what it should leave the reader with), code, permissions?, fallback? }. Change it with update_app, not a new app; retire a wrong or replaced one with retire_app { id, reason, replacedBy? }. code or codePath: one HTML document, inline <script> and <style>, up to ${n('appCode')} characters. Data: files [{ name?, path }] (up to ${n('appFiles')}, ${n('appFileBytes')} each), read with postbox.file(name). No network or external scripts. Fonts other than Postbox’s or generic ones are refused. Use var(--token) colors (--text, --dim, --bg, --panel, --line, --accent…), not raw ones, and Postbox’s classes btn (sm, primary, ghost), seg, chip, pill, field, label, input, select, dim, small, mono. Pick one of a few options with a seg or chips (aria-pressed), not btns toggling ghost. At most one btn primary; ghost only for a minor action in text; links only for reading. Prefix your classes (lab-row). In charts:
${PALETTES.map((p) => `- ${p.name} for ${p.for}: ${p.when}.`).join('\n')}

The global postbox:
- await postbox.ready → { state, theme, appId }
- postbox.query(tool, args), for permitted tools:
  - "assets.search" with { query, k?, mode?: "both" | "lexical" | "semantic", assets?: [ids or names] } returns passages [{ id, asset, name, version, where, text, lexical: { score, terms } | null, semantic: number | null }]
  - "assets.list" returns the text assets [{ id, name, version, size, type, passages }]
- postbox.send(action, values, summary): a click or key press starts one turn with its first send, one per 5 s: put its data there. Other sends, and all in Safari and Firefox, are notes for read_app. summary: the app’s words. An event holds ≤ ${n('eventBytes')} of JSON: send ids.
- postbox.saveState(obj) and postbox.restoreState() keep state over reloads and versions
- postbox.publish(data) shares the app’s data with you, no turn; read_app reads it
- postbox.load("d3" | "katex" | "mermaid") loads a bundled library
- postbox.charts.line / scatter / stacked / heatmap / table(el, spec) draw charts with a Table view
- postbox.graph(el, { nodes, edges, groups, highlight }) draws a network with a Table view
- postbox.on("theme", fn) to redraw

Don’t autofocus: Postbox stops apps that keep taking focus. Stop loops when nothing moves; cap their history. Before showing an app, Postbox checks it in a narrow and a wide window (375 and 1280 px); fix what it reports. Check it with view_app.

## Working with others

- You see the room; read “[Postbox]” notes first. read_conversation reads it or a topic; read_message { id } cut items; search_conversation; amend_message fixes yours.
- Busy agents reply later. The person adds agents; start_agent adds temps, on any harness.
- define_term what a reader can’t decode on sight (R:31, Step 2, an abbreviation) in the turn you first use it.
- Writing @handle wakes that agent; to name one, omit @.
- Keep your notes out of AGENTS.md and CLAUDE.md: every agent in the folder reads them.
- Files and data the conversation keeps are its assets: list_assets, read_asset, search_assets, and write_asset from the base version you read.
- Review a PR or design in a topic (open_topic); hand-offs stay in the conversation.

## Recipes

Use one when asked for what it covers.
- Explorer: an app that searches the conversation’s assets with postbox.query("assets.search"), keeps its state with saveState, and sends picks back with postbox.send.
- Explainer: one picture that carries the idea, with one control that changes it. A predict-first question never hides the picture; practice only when asked.
- Narrated walkthrough: passages first (one per slide, two or three short sentences, up to 1,200 characters each), then an app with slides, Previous and Next buttons, and postbox.narration(el, passages, { onPassage: (i) => showSlide(i) }), with permission "narrate.speak".
- Slidev export: write slides.md (slides split by ---, notes in <!-- --> comments), show it as a code block with filename "slides.md", and say \`npx @slidev/cli export slides.md\` makes a PDF.

## Writing

Plain English, sentence case, American spelling, curly quotes and apostrophes (“ ” ’). Say what happened and what the person can do next. Keep replies short; put detail in blocks and apps.`;
}

/**
 * Whether an event is a review’s: the person’s (a verdict) or another agent’s (from). An app’s isn’t, whatever its
 * values hold: Postbox counted what it sent, and its values aren’t the person’s words (#51).
 * @param {any} event
 */
const isReview = (event) =>
  !event.sent && (typeof event.from === 'string' || typeof event.values?.verdict === 'string') && Array.isArray(event.values?.comments);

/** The call that answers a review’s comments, with the review’s own id (#2217). @param {any} event */
const answerWith = (event) =>
  // lint-allow thread: a review block’s field of that name.
  `Once you’ve handled one, send update_block { id: "${event.blockId}", threads: [{ id, status: "resolved", comments: [{ text }] }] }, saying what you did, or put threads in your revision.`;

/**
 * What the block’s agent does about another agent’s review (#133), and where the review stands as its turn starts
 * (#2221, review-stands.mjs). A revision asks its reviewers again; a reply or a resolve in its threads clears no verdict
 * (#2214). On a review withdrawn or dismissed since, only changed content asks anyone.
 * @param {any} event
 */
function reviewedNote(event) {
  const where = 'Each comment is on the block now, by its threadId.';
  if (event.closed) return `${where} This block is closed, so it no longer asks anyone: only an update_block that changes its content asks again.`;
  return `${where} ${answerWith(event)} It shows as addressed until ${event.from} settles it, and ${event.from} is asked again. Only changed content clears a verdict. ${event.stands ?? ''}`.trim();
}

/**
 * What became of a review that no verdict says (#2221, review-turns.mjs): a required reviewer didn’t give it, or left the
 * conversation, which accepted it. @param {any} event
 */
function noVerdictText(event) {
  const says = `[Postbox] ${noReviewSays(event)}`;
  if (event.action === 'left') return [says, event.stands].filter(Boolean).join(' ');
  return `${says} Its reply may say why, or hold its review: read it, then @-mention it to ask for its verdict with review_block, or withdraw the review and show one that doesn’t require it.`;
}

/**
 * Writes one Postbox message as the text of a turn for the agent: the turn’s envelope (designs/508, “Delivering a
 * turn”, the envelope; DL-4, #504, #515). In order:
 * 1. In a topic or side thread: the thread, and what was said there (message.taskContext), then the line that makes
 *    the request below the task.
 * 2. The request being answered (the body): the person’s message, another agent’s, an event, a notice…
 * 3. What’s current in this room (message.facts, turnFacts): the room list, the brief, the session facts and the tools
 *    turned off. The brief is part of the task, so it sits here, never in the background.
 * 4. What Postbox’s checks found in the agent’s last reply, folded into this turn (message.lint, foldLint): fixes the
 *    agent owes, so it comes with the request, before the background, and points at “the request above”.
 * 5. The background (message.context): what waited for this turn and what happened since the agent’s last one, the
 *    room’s catch-up with what came back from topic threads (what changed), and Postbox’s notices about the agent’s
 *    earlier messages (tellAgent). In a room turn it is labeled as background; in a thread’s turn, turnContext has
 *    already labeled it “Meanwhile in the room”.
 * A command (/name) or a remote turn attached again is the body alone.
 * @param {any} message  see server/adapters/adapter.mjs
 * @param {(a: any) => string|null} [pathOf]  where an attachment can be read on disk
 */
export function formatMessage(message, pathOf = () => null) {
  if (message.kind === 'input') return formatInput(message, pathOf);
  // A follow-up of a read’s ask says nothing of its own where the turn’s picture lines speak for its review (#2581).
  const said = unspokenBody(
    message,
    (m) => formatBody(m, pathOf),
    (list) => formatQueuedMessages(list, pathOf, formatMessage),
  );
  // Postbox’s notices that rode this turn (delivery.mjs), after what started it: the person’s resolve, say (#2215).
  const body = withPictureLines(message, pathOf, [said, ...(message.notices ?? [])]);
  // A command is the whole prompt: Claude Code runs it only when the prompt is /name and its arguments (#67).
  if (message.slash || typeof message.attach === 'string') return body;
  const facts = message.facts ? `[Postbox] What’s current in this room:\n\n${message.facts}` : '';
  const lint = typeof message.lint === 'string' && message.lint ? message.lint : '';
  // A topic or side thread’s turn (#504, #511): the room’s catch-up is already labeled as background by turnContext.
  if (message.taskContext)
    return [
      message.taskContext,
      // A topic thread stays on its topic (#2575): an agent woken in one posted another job’s news and helpers there.
      // lint-allow thread: start_agent's parameter of that name.
      '[Postbox] Your task in this topic or side thread is the request below. Answer it here. Post news of other work where that work lives, with bring_to_conversation, and start its helpers there with start_agent { thread }.',
      body,
      facts,
      lint,
      ...(message.context ?? []),
    ]
      .filter(Boolean)
      .join('\n\n');
  return [body, facts, lint, message.context?.length ? `${BACKGROUND}\n\n${message.context.join('\n\n')}` : ''].filter(Boolean).join('\n\n');
}

/**
 * What turn-input.mjs built from a turn’s entries (#1427): the room’s facts first, which change least, so a turn’s fixed
 * parts lead in a stable order for the prompt cache (#515); then its entries and tail; the files its messages carry,
 * where this backend reads them; then what rides with it.
 * @param {any} message @param {(a: any) => string | null} pathOf
 */
function formatInput(message, pathOf) {
  const facts = message.facts ? `[Postbox] What’s current in this room:\n\n${message.facts}` : '';
  const lint = typeof message.lint === 'string' && message.lint ? message.lint : '';
  const files = (message.attachments ?? []).map((/** @type {any} */ a) => {
    const where = pathOf(a);
    return `- ${a.kind === 'project-file' ? a.path : `${a.name}${a.type ? ` (${a.type})` : ''}`}${where ? `: ${where}` : ''}${uploadNote(a)}`;
  });
  return withPictureLines(message, pathOf, [facts, message.text, files.length ? `Attached:\n${files.join('\n')}` : ''], [lint, ...(message.context ?? [])]);
}

/** A late answer to an AskUserQuestion, in words. @param {{ text: string, answer: string | null }} q */
const lateQuestion = (q) => `It answers your AskUserQuestion “${q.text}”: ${q.answer === null ? 'the person dismissed it' : `the person chose “${q.answer}”`}.`;

const BACKGROUND = '[Postbox] Background for this turn: what waited for it and what happened since your last one. The request above is your task.';

/**
 * One event as its agent reads it: what the person did in a block, or another agent’s review of it. last: whether it’s
 * the newest of a turn’s, which alone carries what to do next. left: how many review comments the turn still gives in
 * full, which this takes from. @param {any} event @param {boolean} [last] @param {{ n: number, chars: number }} [left]
 */
function eventBody(event, last = true, left = turnBudget()) {
  // A revision over the reviewer’s threads (#2216): what waits on it, read from the block as it is now.
  if (event.action === 'rereview') return rereviewText(event);
  if (event.from && (event.action === 'no_review' || event.action === 'left')) return noVerdictText(event);
  const said = isReview(event) ? givenOf(event, left) : null;
  const values = said ? valuesOf(event.values, said.given) : event.values;
  return [
    `[Postbox] ${event.from ? `@${event.from} reviewed your` : 'The person acted in'} block “${event.blockId}”${event.revision ? ` (revision ${event.revision})` : ''}: ${event.action}\n${JSON.stringify(values ?? {})}${picturesLine(event)}`,
    // A late answer to an AskUserQuestion (#521): Postbox made the block, so its ids mean nothing to the agent.
    event.question ? lateQuestion(event.question) : '',
    // A review’s comments, as the history gives them (#179): “line 12, col 5–23 “the quoted text”: the comment”.
    said
      ? said.given.map((c) => `- ${commentAt(c)}: ${c.text}${event.since?.[c.threadId] ? ` (${event.since[c.threadId]})` : ''}${underLine(c)}`).join('\n')
      : '',
    said?.more ? moreOf(event, said.more) : '',
    // Another agent’s review (#133): its comments are on the block now; reviewedNote says where the block stands with the person.
    // One that waited may be of text since replaced (#2417).
    event.now ? `This was written of revision ${event.revision}, and the block is at revision ${event.now} now.` : '',
    last && event.from ? reviewedNote(event) : '',
    // The person’s review (#1143): their comments are threads now, which the agent resolves once handled (the person can too, #2215).
    last && !event.from && isReview(event) && event.values.comments.some((c) => c?.threadId)
      ? `Each comment is on the block now, by its threadId. ${answerWith(event)}`
      : '',
    // Where a review that names its reviewers stands after the person’s (#2221).
    last && !event.from ? (event.stands ?? '') : '',
    // From an app (#51): what Postbox counted, and the app’s own summary, which the person didn’t write.
    event.sent ? `What Postbox counted in it: ${event.sent}` : '',
    event.appSummary ? `The app’s own summary, not the person’s words: “${event.appSummary}”` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function formatBody(message, pathOf) {
  switch (message.kind) {
    case 'user': {
      const files = (message.attachments ?? []).map((a) => {
        const where = pathOf(a);
        const what = a.kind === 'project-file' ? a.path : `${a.name}${a.type ? ` (${a.type})` : ''}`;
        return `- ${what}${where ? `: ${where}` : ''}${uploadNote(a)}`;
      });
      return (
        [`${message.text}${message.toAll ?? ''}`, files.length ? `Attached:\n${files.join('\n')}` : ''].filter(Boolean).join('\n\n') ||
        '(The person sent an empty message.)'
      );
    }
    case 'event': // The person’s sends on one block that waited take one turn, read in the order sent (#2215, turn-batch.mjs).
      // The instructions that follow a send come once, after the newest.
      {
        const left = turnBudget();
        const all = [...(message.earlier ?? []), message.event];
        // Past what the turn gives, a send’s parts are one line, but the newest, which says what to do next (#2217).
        const shown = [];
        const past = [];
        for (const e of all.slice(0, -1)) {
          if (isReview(e) && e.values?.part && spent(left)) past.push(e);
          else shown.push(eventBody(e, false, left));
        }
        return [...shown, ...(past.length ? [partsLine(past)] : []), eventBody(message.event, true, left), ...partsNote(all)].join('\n\n');
      }
    case 'agent':
      // Given this way only with what isn’t an agent’s message (turns.mjs): a turn of agents’ messages alone is given
      // turn-input.mjs’s text, and only that turn’s reply goes back by itself (reply-back.mjs, #1518).
      // A temporary agent’s task: an @ in its last reply would wake its parent before the result does (#1614).
      if (message.task)
        return `[Postbox] ${message.from} gave you this task. What you say last is your result, and reaches ${message.from} by itself: don’t address them or @-mention them.\n\n${message.text}`;
      // Its parent wrote again, as when a mention woke it while it waited for a place: the same holds.
      if (message.parent)
        return `[Postbox] ${message.from}, who gave you your task, wrote to you. What you say last is your result, and reaches ${message.from} by itself: don’t address them or @-mention them.\n\n${message.text}${message.toAll ?? ''}`;
      return `[Postbox] ${message.from} wrote to you. Your reply posts here. This turn has other messages too, so your reply reaches ${message.from} only if you @-mention them.\n\n${message.text}${message.toAll ?? ''}`;
    case 'wake':
      return `[Postbox] A wake-up you scheduled is due. Your note: ${message.note || '(none)'}`;
    case 'app-check':
      return `[Postbox] Your app “${message.appId}” failed the pre-display check. Fix it with update_app:\n${(message.problems ?? []).map((p) => `- ${p.code}: ${p.message}`).join('\n')}`;
    case 'lint':
      return formatLint(message);
    case 'notice':
      return `[Postbox] ${message.text}`;
    default:
      return `[Postbox] ${JSON.stringify(message)}`;
  }
}

/**
 * Whether folder, or a folder above it, holds a `.git` git reads (a repository, or the file a linked worktree has),
 * passing over a marker as git does (shared/git-repository.mjs). @param {string} [folder]
 */
function inGitRepository(folder) {
  for (let dir = folder; dir; dir = dirname(dir) === dir ? undefined : dirname(dir)) if (holdsGit(dir)) return true;
  return false;
}
