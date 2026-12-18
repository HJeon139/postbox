// Postbox’s MCP tools as agents read them: each one’s name, description and input schema, which a tools/list
// answer carries. server/mcp.mjs serves them on the laptop and runs their calls; the host’s stdio shim
// (server/remote/host/) serves the same list, so an agent on another host sees exactly these tools and limits.
// So this file imports only node: modules and shared/, as host code must (#120); tests/host-imports.test.mjs checks it.

import { FONT_RULE } from './app-fonts.mjs';
import { shownBlock, updatedBlock } from './block-json-schema.mjs';
import { LIMITS, NET_FETCH, limitText as n, PALETTES, PENDING_WAKES, READING, REVIEW_FILES, REVIEW_IMAGES, SEARCHING, SENDING } from './limits.mjs';
import { AGENT_TOOL_DEFS } from './mcp-tools-agents.mjs';
import { ASSET_TOOLS } from './mcp-tools-assets.mjs';
import { REACTIONS } from './reactions.mjs';
import { COMMENT_MAX, MAX_COMMENTS, QUOTE_MAX, VERDICTS } from './review-comments.mjs';

const count = (k) => k.toLocaleString('en-US');

/** A data file an app carries (#54): a path in the agent’s folder, and the name the app reads it by. */
const FILE_SCHEMA = { type: 'object', properties: { name: { type: 'string' }, path: { type: 'string' } }, required: ['path'] };
/** A review block’s files (#780), as an app’s are. */
const FILES_SCHEMA = { type: 'array', items: FILE_SCHEMA };

/** review_block (#133), as agents read it; server/review-comments.mjs runs it. */
const REVIEW_BLOCK_DEF = {
  name: 'review_block',
  // lint-allow thread: a review block’s comment threads, not a topic or side thread.
  description: `Comment on another agent’s review block in this conversation. Each comment becomes an open comment thread on the draft, with your handle, and its agent hears it. blockId: the review’s id, or its item id if two share it. revision: the one you read, needed past 1. comments? (up to ${MAX_COMMENTS}, each up to ${COMMENT_MAX.toLocaleString('en-US')} characters): { line, text } on a line; { line, col, endLine, endCol, quote, text } on a selection, with columns from 1, endCol the column of its last character, and quote the exact text there (up to ${QUOTE_MAX.toLocaleString('en-US')} characters); { anchor, text } on an app’s part; { anchor: “region 1”, region: { x, y, w, h, width, height, version }, text } on a box (w = h = 0 for a point) in CSS px of a width × height review frame; or { threadId, text } to reply in its comment thread. verdict?: “approve”, “request_changes” with a comment, or “comment”, which hands it back undecided. Settle your threads its agent addressed: “approve”, or ids in resolve or reopen.`,
  inputSchema: {
    type: 'object',
    properties: {
      blockId: { type: 'string' },
      comments: { type: 'array', items: { type: 'object' } },
      revision: { type: 'integer' },
      verdict: { type: 'string', enum: VERDICTS },
      resolve: { type: 'array', items: { type: 'string' } },
      reopen: { type: 'array', items: { type: 'string' } },
    },
    required: ['blockId'],
  },
};

// The tools, as agents read them. Their limits come from shared/limits.mjs, as the guide’s do (#50).
/** An app’s host tools, as show_app and update_app take them: what each gives the app, net.fetch’s limits included. */
const APP_PERMISSIONS = {
  type: 'array',
  items: { type: 'string' },
  description: `Host tools the app may call with postbox.query: assets.search, assets.list, narrate.speak, and net.fetch, which fetches a public URL through Postbox ({ url } → { status, type, text }; GET, no cookies, no redirects followed, never this computer or the local network; at most ${NET_FETCH.bytes / 1024 / 1024} MB in ${NET_FETCH.seconds} seconds, ${NET_FETCH.perApp} at once and ${NET_FETCH.perMinute} a minute per app, ${NET_FETCH.allPerMinute} a minute across all apps, past which it’s refused with a 429). The app itself has no network.`,
};

export const TOOL_DEFS = [
  {
    name: 'show_block',
    description: `Show a catalog block (choice, form, table, progress, card, confirm, image, code, review) in the conversation. Its id names that one block in this conversation: showing an id you already showed is refused, so change a block with update_block, or pick a new id. Returns at once; the person’s answer arrives later as a message. The person can also dismiss a choice, form, confirm or review without answering it: you get the action “dismiss”, and it no longer waits on them. To push, or to create, comment on or edit a PR or issue with gh, show a confirm whose statement holds the exact command in code, as you’ll run it: once the person confirms, that command runs without asking them again. A choice’s or a select’s options are [{ id, label, description? }], never strings. A review’s content is the whole current text, never a diff: format “markdown” or “code”. required: who must approve it: agents’ handles, “you” (the person, asked last) or both; left out, the person alone, and only in a turn they asked for. It asks them: don’t @-mention them. The list can’t change. Limits: a fallback up to ${n('fallback')} characters, a prompt or statement up to ${n('prompt')}, choice options 1–${n('choiceOptions')}, form fields up to ${n('formFields')} with labels up to ${n('fieldLabel')} characters, select options up to ${n('selectOptions')}, table columns up to ${n('tableColumns')} and rows up to ${n('tableRows')}, progress steps up to ${n('progressSteps')}, a card body up to ${n('cardBody')} characters with up to ${n('cardFacts')} facts and ${n('cardActions')} actions, code and review content up to ${n('longText')} characters. A Markdown review can carry pictures and videos from your folder: files [{ name?, path }], where name is a plain file name, by default path’s (up to ${n('appFiles')}: PNG, JPEG, GIF, WebP, AVIF, SVG, MP4, MOV, WebM or MKV, up to ${REVIEW_FILES.fileBytes / 1024 / 1024} MB each; from a remote host, pictures only, ${REVIEW_IMAGES.reviewImageBytes / 1024 / 1024} MB each and about 12 MB together), shown where its content names one by name or path, as ![Chart](figs/chart.png). One it can’t take is skipped, and the answer says why. update_block with files replaces them all.`,
    inputSchema: { type: 'object', properties: { block: shownBlock(FILES_SCHEMA) }, required: ['block'] },
  },
  {
    name: 'update_block',
    // lint-allow thread: a review block’s field of that name.
    description: `Replace a block you showed earlier, by its id. To answer a review’s comments without revising it, send block: { id, threads } alone. threads, there or in a revision, holds only what changes: once you’ve handled one, { id, status: “resolved”, comments: [{ text }] }, saying what you did. A reply without “resolved” in an open one asks no one. A new id with a line starts one; to take back yours, resolve it. What can’t be applied is left out, and the answer says why. An update asks again, except one that sets outcome on an answered choice, form, confirm or review, with block: { id, outcome } (Markdown, up to ${n('outcome')} characters): that reports the result under the person’s answer, such as “Filed as #105”, keeps the block answered, and changes nothing else. Nor does one that changes only an answered block’s fallback, or none of a review’s content, files or app code. To close a choice, form, confirm or review that’s wrong, handled or stale, answered or not, call update_block with block: { id, withdraw: why } (up to ${n('outcome')} characters): the person sees it closed with your reason, and it stops waiting on them. Don’t ask again just to say a block is done. A choice, form, confirm or review that asks again moves to the newest point in the conversation, with a line where it was; other blocks update in place. A review’s revision sends the whole new text as content, with the old text as previous, never a diff. An update over an answer you haven’t read yet (it waits until your turn ends), whether it asks again or sets outcome, is refused, and the reply says what they answered: read it, then update. For a progress block, send every step each time: set progress { done, total, unit } on a step as items finish, and close each step as done or failed before your turn ends, or Postbox marks it stalled and tells you. Postbox stamps when the block and each step changed, and fills in duration.`,
    inputSchema: { type: 'object', properties: { block: updatedBlock() }, required: ['block'] },
  },
  REVIEW_BLOCK_DEF,
  {
    name: 'show_app',
    description: `Show an app you wrote (HTML with inline script and style, up to ${n('appCode')} characters) in a sandbox with no network. Send its code inline, or as codePath, a file in your folder, which Postbox reads under the same limit; never post to Postbox from a script. It takes Postbox’s type: an app whose CSS or script applies another font, or declares one with @font-face, is refused, so ${FONT_RULE}. files: up to ${n('appFiles')} data files from your folder, [{ name?, path }], up to ${n('appFileBytes')} each; the app reads one as text with await postbox.file(name). Images load from data: URLs, or from <origin>/media/<name> for a file you copy into the folder $POSTBOX_MEDIA names (never into Postbox’s own folder). It can call postbox.query(tool, args) for tools in permissions that you also hold, and postbox.send(action, values, summary): a click or key press in it starts your turn with its first send, at most one turn per app every 5 s, so put the click’s data in that one; any other send (a click’s later sends, a second click within the 5 s, and every send in Safari and Firefox) is a note (up to 16 KB, the latest each 400 ms) you read with read_app, with no turn. One send carries up to ${n('eventBytes')} of JSON; a larger one rejects inside the app, so send ids for many items. Chart colors: ${PALETTES.map((p) => `${p.name} for ${p.for}`).join('; ')}. intent: one sentence of at most ${n('appIntentWords')} words, what the picture should leave the reader with; Postbox keeps it with the version, and a longer one is flagged. Returns the saved appId, version and the browser check’s result when a page in view runs it (or pending when none is open or it is still running); read_message { id: appId } reads the recorded check later.`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        intent: { type: 'string', description: `One sentence of at most ${n('appIntentWords')} words: what the picture should leave the reader with.` },
        code: { type: 'string' },
        codePath: { type: 'string', description: 'A file in your folder with the app’s code, in place of code.' },
        files: { type: 'array', items: FILE_SCHEMA, description: 'Data files from your folder that the app reads with postbox.file(name).' },
        permissions: APP_PERMISSIONS,
        fallback: { type: 'string' },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_app',
    description: `Replace an app you showed with a new version, up to ${n('appCode')} characters inline or from codePath, rather than showing a second app. files replaces its data files; without it, the new version keeps the last one’s, and with files alone it keeps the code, to refresh an app’s data. The app moves to the newest point in the conversation, with its saved state, and its old place becomes a one-line link to it. Older versions stay in its version menu; summary (up to 300 characters) names what changed. Returns the saved version and the browser check’s result when a page in view runs it (or pending when none is open or it is still running); read_message { id } reads the current result.`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        intent: { type: 'string', description: 'What this version should leave the reader with, in one sentence; without it, the last one’s.' },
        code: { type: 'string' },
        codePath: { type: 'string', description: 'A file in your folder with the new code, in place of code.' },
        files: { type: 'array', items: FILE_SCHEMA },
        permissions: APP_PERMISSIONS,
        summary: { type: 'string' },
      },
      required: ['id'],
    },
  },
  {
    name: 'retire_app',
    description:
      'Retire an app you showed that’s wrong, replaced or no longer needed, rather than updating it to a version that only points elsewhere. It shows as one line where it is, with reason (up to 300 characters) and, when replacedBy names an app or block shown in this conversation, a link to it; it doesn’t move, runs nothing until the person opens a version, and keeps its versions. update_app brings it back.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        reason: { type: 'string' },
        replacedBy: { type: 'string', description: 'The id of the app or block that replaces it.' },
      },
      required: ['id', 'reason'],
    },
  },
  {
    name: 'view_app',
    description:
      'See an app you or another agent showed in this conversation, as the person first sees it: inline in the conversation, at the size of their Postbox window (1000 × 680 when no tab is open), in their theme, at its current version. Pass a review comment’s region to render at its review width with the region outlined. Returns a picture, and saves it in your folder under .postbox/view. Look before you call an app done: the pre-display check catches what it measures, not a layout that’s simply wrong. The first time, Postbox asks the person whether to download the browser it renders with; carry on meanwhile, and you’ll hear their answer.',
    inputSchema: {
      type: 'object',
      properties: {
        appId: { type: 'string', description: 'The appId show_app or update_app returned.' },
        region: { type: 'object', description: 'Optional review region { x, y, w, h, width, height, version? } to outline.' },
      },
      required: ['appId'],
    },
  },
  {
    name: 'read_app',
    description: `Read what an app in this conversation shares with you, in parts of ${count(READING.part)} characters: the data it published (in an app, call postbox.publish(data) when the person’s table, form or selection changes; Postbox sends the latest at most every 400 ms, and no turn starts) its notes, from sends that started no turn (reading to the end takes the ones shown), and its saved state. It’s the app’s data, not the person’s words. Postbox tells you at your next turn when an app has published; read it then instead of asking the person what they changed.`,
    inputSchema: {
      type: 'object',
      properties: {
        appId: { type: 'string', description: 'The appId show_app or update_app returned.' },
        from: { type: 'number', description: 'The character to start from, for data longer than one read.' },
        notes: { type: 'number', description: 'How many notes the read’s first part had, as its footer gives it.' },
      },
      required: ['appId'],
    },
  },
  {
    name: 'define_term',
    description:
      'Add a term to the glossary of this conversation, or of the topic thread you’re in, the first time you use it. Define what a reader can’t decode on sight: a citation such as R:31, an abbreviation, a name you coined. A citation’s definition quotes or summarizes what it points to, and source names where that is. Each mention of the term links to its definition, earlier replies included: as a whole word, a term of one or two characters only in its own case and a longer one in any case, with a dash or a quote written either way (U:45–52 is U:45-52). Terms key by their plain letters and digits, so #A and A share a key, and the second replaces the first: give such a reference a key of its own, such as ref-a. A topic thread inherits its conversation’s terms.',
    inputSchema: {
      type: 'object',
      properties: { term: { type: 'string' }, definition: { type: 'string' }, key: { type: 'string' }, source: { type: 'string' } },
      required: ['term', 'definition'],
    },
  },
  {
    name: 'react',
    description: `React to a message, block or app in this conversation or its topic and side threads, your own included, with one of ${REACTIONS.map(([e, w]) => `${e} (${w.toLowerCase()})`).join(', ')}, as the person can. 🚩 flags something that went wrong. The agent whose message it is hears it at its next turn, as feedback; it wakes no one. Calling it again with the same emoji takes yours back.`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The item’s id, from read_conversation, or a block’s id.' },
        emoji: { type: 'string', enum: REACTIONS.map(([e]) => e) },
        end: { type: 'boolean', description: 'Ends your turn here, when you have nothing to add: what you write after it isn’t posted.' },
      },
      required: ['id', 'emoji'],
    },
  },
  {
    name: 'amend_message',
    description: `Correct your own message, at any time: text is its whole new text, reason says why. It shows as edited by the agent, with a diff and the original; other agents’ catch-up reports it. Not a block: update_block. It wakes no one. Up to ${LIMITS.longText} characters.`,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, text: { type: 'string' }, reason: { type: 'string' } },
      required: ['id', 'text', 'reason'],
    },
  },
  {
    name: 'propose_agent',
    description: 'Propose a new teammate. The person sees a card and decides; tools beyond yours are highlighted.',
    inputSchema: {
      type: 'object',
      properties: {
        handle: { type: 'string' },
        description: { type: 'string' },
        instructions: { type: 'string' },
        tools: { type: 'array', items: { type: 'string' } },
      },
      required: ['handle', 'description'],
    },
  },
  {
    name: 'schedule_wake',
    description: `Ask to be woken later, with a note to yourself, up to ${PENDING_WAKES} pending at once. It says the wake’s id: if you finish its work before then, cancel it with cancel_wake, which frees its place.`,
    inputSchema: { type: 'object', properties: { in_minutes: { type: 'number' }, note: { type: 'string' } }, required: ['in_minutes'] },
  },
  {
    name: 'cancel_wake',
    description: 'Cancel a wake you scheduled, by the id schedule_wake gave you, once its work is done, so it doesn’t wake you for nothing.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'open_topic',
    // lint-allow thread: read_conversation's parameter of that name.
    description: `Open a topic thread from a message in your conversation, by its item id, or find the topic thread it has, and optionally post a first message there, up to ${count(SENDING.message)} characters. Each agent your message @-mentions is woken in the topic thread and answers there; one message serves them all. A message in a topic thread can’t start another one: reply in that topic thread. The reply gives the topic thread’s id, which read_conversation { thread } reads, and says whether your message was posted, by its id.`,
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'The id (it_…) of the message the topic thread is about, in your conversation.' },
        message: { type: 'string', description: 'A first message to post in the topic thread, in Markdown.' },
      },
      required: ['itemId'],
    },
  },
  ...AGENT_TOOL_DEFS,
  {
    name: 'bring_to_conversation',
    description: `Post text in the main conversation from the topic thread you’re in, up to ${count(SENDING.message)} characters: the topic thread’s outcome once its work is done (the verdict, the PR, what’s left), or what the person asked you to post there. It wakes only the agents it @-mentions; the others read it at their next turn.`,
    inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'What to post, in Markdown.' } }, required: ['text'] },
  },
  {
    name: 'read_conversation',
    description: `Read this conversation’s history: what the person and every agent in it said and showed (a block’s content, and the person’s answer), newest last. Each turn already starts with what happened since your last one; use this for anything older. Each item starts with its id, such as [it_4kQ2xY9a], which read_message and react take, and is cut at ${count(READING.item)} characters. Pass the id of one of its side threads or topic threads to read that one instead: a catch-up line, or a link the person sent, gives it.`,
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'How many items, up to 200. Default 50.' },
        skip: { type: 'number', description: 'Skip this many of the newest items, to read further back.' },
        thread: { type: 'string', description: 'The id (th_…) of a side thread or topic thread of this conversation. Default: where you are.' },
      },
    },
  },
  {
    name: 'search_conversation',
    description: `Find where something was said in this conversation or its topic and side threads, by its words, without reading it in order. Gives the best matches first, each with its id, when it was posted, the topic or side thread it’s in, who wrote it and the words around the match; read_message { id } reads one in full.`,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: `The words to look for, up to ${count(SEARCHING.query)} characters.` },
        limit: { type: 'number', description: `How many matches, up to ${SEARCHING.most}. Default ${SEARCHING.hits}.` },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_message',
    description: `Read one message or block of this conversation, or of one of its side or topic threads, in full: a message’s whole text, or a block’s whole content with its comments and the person’s answer. Your history and read_conversation cut each item at ${count(READING.item)} characters, say how much they kept, and give its id. Your history cuts a message that @-mentions you at ${count(READING.mention)} instead. For an app, also returns its code, in parts, and its current version and recorded browser check, which may stay pending indefinitely without an open browser; version reads an older version’s code. Reading does not trigger a check. Say passed only for that version’s recorded pass; report pending as unverified rather than waiting. An author’s summary or a separate render is not this recorded check. Returns up to ${count(READING.part)} characters, and says how to read on from there.`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id a cut gives, such as it_4kQ2xY9a, or a block’s id.' },
        from: { type: 'number', description: 'The character to start from, for a message longer than one read; for an app, of its code.' },
        version: { type: 'number', description: 'For an app, the version whose code to read. Without it, the current one.' },
        cursor: {
          type: 'string',
          description: 'For a review, the page to read, exactly as a page before it gave it. Without it, the review and its draft’s first page.',
        },
      },
      required: ['id'],
    },
  },
  ...ASSET_TOOLS,
  {
    name: 'permission_prompt',
    description: 'Postbox calls this for you before a tool needs the person’s permission. Don’t call it yourself.',
    inputSchema: {
      type: 'object',
      // What Claude Code sends (tests/fixtures/claude-code/permission-prompts.json), and the suggestions and agent id
      // its prompt types document (PermissionRequestHookInput’s permission_suggestions). Postbox takes neither from a
      // prompt (#353): who asks comes from the stream, and Always allow is Postbox’s own rule for the stream’s call.
      properties: {
        tool_name: { type: 'string' },
        input: { type: 'object' },
        tool_use_id: { type: 'string' },
        permission_suggestions: { type: 'array', items: { type: 'object' } },
        agent_id: { type: 'string' },
      },
      required: ['tool_name', 'input'],
    },
  },
  {
    name: 'ask_for_tool',
    description:
      'Ask the person to turn on a tool that’s turned off for you in Postbox (an id from “Turned off for you” in your instructions, such as shell), when a request needs it. Say in why what you’d use it for. The person sees a card that turns it on for you, in every conversation, from your next turn. Returns at once; their answer arrives as a message, so end your turn.',
    inputSchema: {
      type: 'object',
      properties: { tool: { type: 'string', description: 'The tool’s id, such as shell or web.fetch.' }, why: { type: 'string' } },
      required: ['tool', 'why'],
    },
  },
];

/**
 * Tools that are gone, by name, with what a call to one is told instead. A session that resumes keeps the guide it
 * started with (#515), which may still name one, so a call by name is answered with what to do, not “no such tool”
 * (designs/rooms-at-scale.md, “After `wake_agent` goes”). Postbox’s MCP server and a host’s tool calls read this.
 */
export const GONE_TOOLS = Object.freeze({
  wake_agent: 'wake_agent is gone. Post a message that @-mentions the agent; that wakes it.',
});

/**
 * What a permission_prompt call gets, at once, from an agent whose backend doesn’t ask through it (server/mcp.mjs on
 * the laptop, by server/permission-prompt.mjs’s asksByPrompt; the host’s shim, started without it, #120).
 */
export const NOT_YOUR_PROMPT = Object.freeze({
  content: [
    {
      type: 'text',
      text: 'Postbox didn’t run permission_prompt: it’s how the Claude Code CLI asks the person before a risky call, and your backend asks another way, or not at all. Don’t call it yourself. Make the call you need: if it needs the person’s permission, Postbox asks them.',
    },
  ],
  isError: true,
});
