// How a conversation item reads to an agent, in its history, catch-up, topic-thread opener and read tools (#109,
// #153). Memory’s describeItem and topicRootLine call these, with Memory first (designs/architecture/services.md, “Memory”).

import { READING } from '../shared/limits.mjs';
import { senderName } from '../shared/profile.mjs';
import { escapeRegExp } from '../shared/regex.mjs';
import { MODEL_IMAGE_TYPES } from '../shared/remote-protocol-parts.mjs';
import { commentAt, underLine } from '../shared/review-comments.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { amendedLine } from './amended-line.mjs';
import { appCheckText } from './app-check-status.mjs';
import { closedText } from './block-update.mjs';
import { clipText, fenced } from './helpers.mjs';
import { uploadNote } from './message-attachments.mjs';
import { reviewText } from './review-text.mjs';

const COMMAND_CONTEXT = 4000;
const count = (n) => n.toLocaleString('en-US');
/**
 * An item’s text cut to n characters for an agent’s history. A cut says how much was kept and gives the id
 * read_message takes, so the agent can read the rest (#109).
 */
export const clipItem = (s, n, id) => {
  const t = String(s ?? '');
  if (t.length <= n) return t;
  // Never inside a character (#675): a pair the cut would split goes whole to read_message.
  const kept = cutText(t, n);
  return `${kept}… (${count(kept.length)} of ${count(t.length)} characters; read_message { id: "${id}" } has the rest)`;
};

/**
 * What a block holds, as text an agent can read and quote (#153): a review, card or code block’s content, a choice
 * or form’s prompt and options or fields, any other block’s fallback, and the person’s answer if there is one. An
 * app is its title alone, which its agent’s line names. A review starts with its revision, which a verdict names, and
 * where it stands (#2221).
 * @param {any} store @param {any} it  a block item @param {any} se  whose point of view it’s from, or null
 * @param {any} [reader]  the session reading it, which a read tool names with no point of view
 */
function blockContent(store, it, se, reader = se) {
  const b = it.block ?? {};
  const out = [];
  switch (b.type) {
    case 'review':
      out.push(...reviewText(store, it, se?.handle, reader?.handle));
      break;
    case 'card':
      if (b.body) out.push(b.body);
      if (b.facts?.length) out.push(lines(b.facts.map((f) => `${f.label}: ${f.value}`)));
      if (b.actions?.length) out.push(`Buttons: ${b.actions.map((x) => x.label).join(' · ')}`);
      break;
    case 'code':
      out.push(`${b.filename ? `${b.filename}:\n` : ''}${fenced(b.code ?? '', b.language)}`);
      break;
    case 'choice':
      if (b.prompt) out.push(b.prompt);
      out.push(
        `Options${b.multiple ? ' (any of them)' : ''}: ${b.options.map((o) => o.label).join(' · ')}${b.other ? `, or their own (${b.other.label})` : ''}`,
      );
      break;
    case 'form':
      if (b.prompt) out.push(b.prompt);
      out.push(`Fields:\n${lines(b.fields.map(fieldLine))}`);
      break;
    case 'confirm':
      out.push(b.statement);
      break;
    case 'app':
      return '';
    default:
      out.push(String(b.fallback ?? ''));
  }
  const a = it.answered ? it.answer : null;
  if (it.closed) out.push(closedText(it));
  else if (a) out.push(answerText(b, a));
  if (b.outcome) out.push(`Outcome: ${b.outcome}`);
  return out.filter(Boolean).join('\n\n');
}

/**
 * Who the person’s message went to, as its line says it: “ to @alpha”, or nothing for an item from before recipients
 * were kept. Without it, an agent took a message to another agent as its own to act on.
 * @param {any} i  a user item
 */
const toWhom = (i) => (i.to?.length ? ` to ${i.to.map((/** @type {string} */ h) => `@${h}`).join(', ')}` : '');

/**
 * The person’s message as a line: “The person, to @alpha: …”, or “The person: …” for one with no recipients kept. With
 * more than one person, the sender is named (#1742, shared/profile.mjs’s senderName).
 */
const personSaid = (memory, i) => `${senderName(memory.store.state.people, i.personId)}${i.to?.length ? `,${toWhom(i)}` : ''}`;

/** A bulleted list, one line per entry. */
const lines = (list) => list.map((x) => `- ${x}`).join('\n');

/** A form field as blockContent lists it: its label, kind, whether it’s required, and a select’s options. */
function fieldLine(f) {
  const required = f.required ? ', required' : '';
  const options = f.options ? `: ${f.options.map((o) => o.label).join(' · ')}` : '';
  return `${f.label} (${f.kind}${required})${options}`;
}

/** What a topic thread’s opener calls the block it started from. @param {string | undefined} type */
function blockNoun(type) {
  if (type === 'app') return 'app';
  if (type) return `${type} block`;
  return 'block';
}

/** A block’s title as its line names it, in quotes, or nothing. @param {unknown} title */
const titled = (title) => (title ? ` “${clipText(String(title), 200)}”` : '');

/** What a failed or retried reply says it was (#485), or nothing for one that answered. */
function failedNote(i) {
  if (i.status !== 'failed' && i.status !== 'retried') return '';
  const what = i.status === 'retried' ? 'failed and was retried' : 'failed';
  return ` (this reply ${what}: ${clipText(i.error || 'unknown', 200)})`;
}

/** How the note on a reply still being written starts (writingNote). */
const WRITING = 'still writing this reply:';
/**
 * The note on a reply still being written, as a line read it: a copy of the line is the reply’s words with or without
 * it, since the reply may have been done or not when the line was read and when it was copied (server/copied-line.mjs).
 */
export const WRITING_NOTE = new RegExp(` \\(${escapeRegExp(WRITING)}[^()]*\\)`);

/**
 * What a reply still being written says it is, or nothing for one that ended. Its words are stored in windows while its
 * turn runs, so a reader gets them to the last window, and later ones only from read_message once the reply is done
 * (designs/architecture/live-progress.md, “What reads the store while a turn runs”).
 */
function writingNote(i) {
  if (i.status !== 'streaming') return '';
  return ` (${WRITING} what it has said so far, and read_message { id: "${i.id}" } reads all of it once it’s done)`;
}

/**
 * Who shared an item from another thread: an agent that posted it itself with bring_to_conversation, which any turn
 * in the thread may since #382, the person sharing an agent’s message, or the person’s own.
 */
function sharedBy(i) {
  if (i.agent) return `, posted by @${i.handle}`;
  if (i.handle) return `, by @${i.handle}`;
  return ', by the person';
}

/** A review’s comments, one `- line 12: …` line each: the block’s own line and an answer line read them alike (#1253). */
const commentLines = (comments) => lines(comments.map((c) => `${commentAt(c)}: ${c.text}${underLine(c)}`));

/** The person’s answer to a block, as blockContent gives it. */
function answerText(b, a) {
  const v = a.values ?? {};
  if (b.type === 'review') {
    const comments = Array.isArray(v.comments) ? v.comments : [];
    const verdict = String(a.voice ?? '').replace(/^Submitted review: /, '');
    const notes = comments.length ? `\n${commentLines(comments)}` : '';
    return `The person’s review: ${verdict}${notes}`;
  } else if (b.type === 'form') {
    const shown = (f) => {
      const x = v[f.id];
      if (f.kind === 'toggle') return x ? 'on' : 'off';
      if (f.kind === 'select') return f.options?.find((o) => o.id === x)?.label ?? x;
      return String(x);
    };
    // Own keys only: an unanswered field with an id like “constructor” would read Object’s (#247).
    const filled = b.fields.filter((f) => Object.hasOwn(v, f.id) && v[f.id] !== undefined && v[f.id] !== '');
    return `The person answered:\n${lines(filled.map((f) => `${f.label}: ${shown(f)}`)) || '- (nothing filled in)'}`;
  } else if (b.type === 'choice') {
    const picked = (v.selected ?? []).map((id) => b.options.find((o) => o.id === id)?.label ?? id);
    return `The person answered: ${[...picked, ...(v.other ? [`“${v.other}”`] : [])].join(' · ')}`;
  } else return `The person answered: ${a.voice ?? a.action}`;
}

/**
 * A message’s attachments, for the agent reading it (#671). A local agent gets the path it can open, as the turn the
 * message was sent to gives it (guide.mjs’s formatBody); one on a remote host gets their names, since only that turn
 * copies them there (remote/attachments.mjs). With no reader, the names alone.
 * @param {import('./memory-service.mjs').Memory} memory @param {any[] | undefined} list @param {any} reader  the session reading it, or null @param {string} id  the message’s
 */
function attachedText(memory, list, reader, id) {
  if (!list?.length) return '';
  const remote = Boolean(reader && memory.placement?.hostOf(memory.personas.forSession(reader)));
  const names = list.map((a) => {
    const name = a.name ?? a.path;
    const where = reader && !remote ? memory.assets.attachmentPath(reader.threadId, a) : null;
    return `${where ? `${name} at ${where}` : name}${uploadNote(a)}`;
  });
  return ` [attached: ${names.join(', ')}]${howToSee(memory, list, reader, { remote, id })}`;
}

/**
 * What an agent reading an earlier message does to see its files (#2896): read_message gives the pictures to a backend
 * that sees a tool’s images, with no permission card, and on a host nothing opens the rest.
 * @param {import('./memory-service.mjs').Memory} memory @param {any[]} list @param {any} reader @param {{ remote: boolean, id: string }} o
 */
function howToSee(memory, list, reader, { remote, id }) {
  const sees = reader && memory.placement?.adapters?.get(memory.personas.forSession(reader)?.backend)?.capabilities?.images === true;
  // By the upload Postbox stored: one that failed has none, and read_message has no picture of it to give.
  const stored = (/** @type {any} */ a) => memory.store.state.files?.[a.fileId];
  const pictures = sees ? list.filter((a) => stored(a)?.sha256 && MODEL_IMAGE_TYPES.includes(stored(a).type)).length : 0;
  const see = pictures ? ` read_message { id: "${id}" } shows you the ${pictures === 1 ? 'picture' : 'pictures'}.` : '';
  if (!remote || pictures === list.length) return see;
  return `${see} Your host can’t open ${pictures ? 'the other files' : 'attachments from earlier messages yet'}: ask the person to paste what you need.`;
}

/**
 * The message a topic thread started from, for an agent’s first turn there (#81, #228); null for anything else.
 */
export function topicRootLine(memory, se, t) {
  if (t?.kind !== 'topic') return null;
  const root = memory.store.item(t.parentId, t.rootItemId);
  if (!root) return null;
  // The thread is about this message, so it gets more room than an item in the catch-up.
  const text = (s) => clipItem(s, 4000, root.id);
  const from = 'This thread started from';
  switch (root.kind) {
    case 'user':
      return `${from} the person’s message${toWhom(root)}: ${text(root.text)}${attachedText(memory, root.attachments, se, root.id)}`;
    case 'agent':
      return `${from} @${root.handle}’s message${writingNote(root)}: ${text(root.text)}`;
    case 'block': {
      // The title names it; what it holds is the text an agent can quote (a draft, or a table’s rows) (#153).
      const b = root.block ?? {};
      const body = (root.valid && blockContent(memory.store, root, se)) || String(b.fallback ?? root.fallback ?? '');
      return `${from} @${root.handle}’s ${blockNoun(b.type)}${titled(b.title)}: ${text(body)}`;
    }
    default: {
      const line = describeItem(memory, root, se, READING.item, se);
      return line ? `${from} this message: ${line}` : null;
    }
  }
}

/**
 * The person’s message as one line, with the files it carried. One they removed before any agent read it is still in the
 * conversation, but asks nothing any more, so its words aren’t given (#1404); nor to an agent they removed it for.
 * @param {any} memory @param {any} i @param {(s: string) => string} text  clips to the line’s length @param {any} reader
 */
function personLine(memory, i, text, reader) {
  if (i.removed) return `${personSaid(memory, i)}: (a message removed before any agent read it)`;
  if (reader && i.removedFor?.includes(reader.id)) return `${personSaid(memory, i)}: (a message the person removed for you before you read it)`;
  return `${personSaid(memory, i)}: ${text(i.text)}${attachedText(memory, i.attachments, reader, i.id)}`;
}

/**
 * The person’s answer to a block, as another agent reads it: which block, whose and by its id, so an agent with two
 * open reviews can tell them apart, with a review’s comments, cut as the line is (#1253). The block’s own agent hears
 * it as an event, so it gets no line. A cut in the comments points at this line, which keeps this answer’s whole.
 * @param {any} memory @param {any} i @param {any} se @param {(s: string) => string} text @param {number} n  the line’s budget
 */
function answerLine(memory, i, se, text, n) {
  const block = i.blockItemId && memory.store.item(se?.threadId, i.blockItemId);
  // The block’s own agent hears it as an event; se is the reader, which a read with no session still names.
  if (se && (i.answerTo?.sessionId ?? block?.sessionId) === se.id) return null;
  // An app’s summary is its own wording, never the person’s (#51).
  const quote = i.quote ? `\nThe app’s own summary, not the person’s words: “${text(i.quote)}”` : '';
  // The line’s own record of the block it answered; a line from before it kept one reads the block, when it’s found.
  const to = i.answerTo ?? (block?.block ? { ...block.block, handle: block.handle } : null);
  const on = to ? ` answered @${to.handle}’s ${to.type}${to.title ? ` “${text(to.title)}”` : ''} (${to.id})` : '';
  const comments = Array.isArray(i.comments) ? i.comments : [];
  const notes = comments.length ? `\n${clipItem(commentLines(comments), n, i.id)}` : '';
  return `The person${on}: ${text(i.text)}${notes}${quote}`;
}

/**
 * One conversation item as a line an agent can read, from the point of view of `se`; null to leave it out. Its
 * text is cut at n characters, saying so (#109). `reader` is the session its attachments are given to, or null for
 * none (#671). Runtime’s describeItem decides the defaults: `se` and `n` as given, and the reader as `se`.
 * @param {import('./memory-service.mjs').Memory} memory @param {any} i @param {any} se @param {number} n @param {any} reader
 */
export function describeItem(memory, i, se, n, reader) {
  const text = (s) => clipItem(s, n, i.id);
  switch (i.kind) {
    case 'user':
      return personLine(memory, i, text, reader);
    case 'agent':
      // A reply that wrote its text and then failed still reaches the others, marked: it had been dropped, so a
      // report written before the turn failed reached no one (#485).
      // One retried since says so too: the retry’s reply follows it.
      if (!i.text) return null;
      return `@${i.handle}${failedNote(i)}${writingNote(i)}: ${text(i.text)}`;
    case 'block': {
      if (!i.valid) return null;
      // What it holds comes with it, so another agent can review it (#153).
      const body =
        n === Number.POSITIVE_INFINITY && i.block.type === 'app' && memory.store.state.apps[i.block.id]?.itemId === i.id
          ? appCheckText(memory.store.state.apps[i.block.id])
          : blockContent(memory?.store, i, se, reader);
      const what = i.block.type === 'app' ? 'an app' : `a ${i.block.type} block`;
      const title = i.block.title ?? (i.block.type === 'app' ? i.block.fallback : null);
      const holds = body ? `${body.includes('\n') ? ':\n' : ': '}${body}` : '';
      return text(`@${i.handle} showed ${what}${titled(title)}${holds}`);
    }
    case 'voice':
      return answerLine(memory, i, se ?? reader, text, n);
    case 'shared': {
      const asked = i.question ? `The person asked: “${text(i.question)}” ` : '';
      return `${i.summary ? 'Summary' : 'Shared'} from the thread “${i.fromTitle}”${sharedBy(i)}: ${asked}${text(i.text)}`;
    }
    case 'system':
      if (i.variant === 'wake') return `${i.from === 'you' ? 'The person' : `@${i.from}`} woke @${i.to}`;
      // The amender wrote it and knows; the others read the reason and the new text, the old one a read_message away.
      if (i.variant === 'amended') return i.handle === reader?.handle ? null : amendedLine(memory, i, reader, text);
      if (i.variant === 'joined') return `@${i.to} joined`;
      if (i.variant === 'left') return `@${i.to} left`;
      if (i.variant === 'child') return childLine(i, text);
      if (i.variant === 'child-gone') return text(i.text);
      return null;
    case 'sidelink': {
      const gist = i.threadSummary ? `; in short, as a model summarized it: “${i.threadSummary}”` : '';
      return `@${i.from} and @${i.to} talked in a side thread (${i.count ?? 0} messages${gist}; read_conversation with thread: "${i.sideThreadId}" reads it)`;
    }
    case 'command':
      // A `!command` the person ran (#67), with its output, as Claude Code’s bash mode passes it on.
      return commandLine(i);
    case 'proposal':
      return `@${i.handle} proposed a new teammate, @${i.proposal?.handle}`;
    default:
      return null;
  }
}

/** A `!command` the person ran (#67), with its output, as describeItem gives it. */
function commandLine(i) {
  const out = String(i.text ?? '');
  const tail = out.length > COMMAND_CONTEXT ? `…${out.slice(-COMMAND_CONTEXT)}` : out;
  const ran = `The person ran \`${clipText(String(i.command), 500)}\` in ${i.cwd} (${commandEnd(i)}).`;
  if (!tail.trim()) return `${ran} No output.`;
  const which = i.cut || tail !== out ? ', the end of it' : '';
  return `${ran} Output${which}:\n\`\`\`\n${tail}\n\`\`\``;
}

/** How a `!command` stands: still running, stopped, never started, or exited with its code or signal. */
function commandEnd(i) {
  if (i.status === 'running') return 'it’s still running';
  if (i.status === 'stopped') return 'they stopped it';
  if (i.error) return `it couldn’t start: ${i.error}`;
  return `it exited with ${i.exitCode ?? i.signal}`;
}

/** What became of a child agent, by its line’s state (child-close.mjs). */
const CHILD_STATE = /** @type {Record<string, string>} */ ({
  waiting: 'waits for a place on its computer to start',
  working: 'is at work on it',
  done: 'finished it and left',
  failed: 'failed and left',
  stopped: 'was stopped and left',
});

/** The line that a child agent started (children.mjs), with how it stands. @param {any} i @param {(t: string) => string} text */
const childLine = (i, text) =>
  `@${i.by} started @${i.handle}${i.copyOf ? `, a copy of @${i.copyOf},` : ''} for one task${i.batch?.of > 1 ? `, one of ${i.batch.of} together` : ''}, and it ${CHILD_STATE[i.state] ?? 'left'}${i.branch ? `, with its changes on ${i.branch}` : ''}: “${text(i.text)}”`;
