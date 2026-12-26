// The checks Postbox runs on what an agent sends, and the lint message that takes their problems back to it.
//
// Every check returns problems, { code, message, scope }. The runtime gathers the problems one agent turn caused,
// from the server’s own checks and from what the browser measured, into one lint turn (Runtime.lint). scope says
// what a problem is about, so the message can group them:
//   { kind: 'term', term, key }          a coined term the reply used without defining it
//   { kind: 'diagram', index, excerpt }  a Mermaid diagram in the reply; index is null when it can’t be told apart
//   { kind: 'reply' }                    the reply as a whole
//   { kind: 'app', id, title }           an app the agent showed
//   { kind: 'block', id, title }         a block the agent showed

import { mapCodeSpans } from '../shared/code-spans.mjs';
import { lintTerms, numberedTerms } from './lint.mjs';
import { PICTURE_CODES, pictureLint } from './visual-checks.mjs';

/** @typedef {{ kind: string, [k: string]: any }} Scope */
/** @typedef {{ code: string, message: string, scope: Scope }} Problem */

const MAX_PROBLEMS = 30;

/**
 * The problems from the diagram linter (shared/diagram-lint.mjs), one per problem per diagram.
 * @param {{ index: number|null, excerpt: string, problems: { code: string, message: string }[] }[]} diagrams
 * @returns {Problem[]}
 */
export function diagramProblems(diagrams) {
  return diagrams.flatMap((d) =>
    d.problems.map((p) => ({ code: p.code, message: p.message, scope: { kind: 'diagram', index: d.index ?? null, excerpt: d.excerpt } })),
  );
}

/**
 * The message for a lint turn. It carries the problems, and for the scripted mock backend the same problems as
 * the lists it reads: undefinedTerms [{ term, key }] and diagrams [{ index, excerpt, problems }].
 * @param {Problem[]} problems
 */
export function lintMessage(problems) {
  const seen = new Set();
  const list = problems
    .filter((p) => {
      const k = `${p.code}\n${p.message}\n${JSON.stringify(p.scope)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, MAX_PROBLEMS);
  const undefinedTerms = list.filter((p) => p.scope.kind === 'term').map((p) => ({ term: p.scope.term, key: p.scope.key }));
  /** @type {Map<string, { index: number|null, excerpt: string, problems: { code: string, message: string }[] }>} */
  const diagrams = new Map();
  for (const p of list.filter((x) => x.scope.kind === 'diagram')) {
    const k = `${p.scope.index}\n${p.scope.excerpt}`;
    if (!diagrams.has(k)) diagrams.set(k, { index: p.scope.index, excerpt: p.scope.excerpt, problems: [] });
    diagrams.get(k)?.problems.push({ code: p.code, message: p.message });
  }
  return { kind: 'lint', problems: list, undefinedTerms, diagrams: [...diagrams.values()] };
}

/**
 * Writes a lint message as the text of the agent’s turn: what was found, grouped by what it’s about, then what
 * to do. A lint turn that only needs tool calls needs no reply, so the agent is told it can end its turn.
 * folded: the problems come with the agent’s next turn instead, before its message.
 * @param {{ problems?: Problem[] }} message  @param {{ folded?: boolean }} [opts]
 */
export function formatLint(message, { folded = false } = {}) {
  const problems = message.problems ?? [];
  const of = (kind) => problems.filter((p) => p.scope.kind === kind);
  const groups = (kind) => {
    /** @type {Map<string, Problem[]>} */
    const by = new Map();
    for (const p of of(kind)) {
      const k = JSON.stringify(p.scope);
      by.set(k, [...(by.get(k) ?? []), p]);
    }
    return [...by.values()];
  };
  const lines = (ps) => ps.map((p) => `- ${p.message}`).join('\n');
  const parts = [];
  const todo = [];
  const terms = of('term');
  if (terms.length) {
    parts.push(`Your reply used terms you haven’t defined. Define each with define_term:\n${terms.map((p) => `- ${p.scope.term}`).join('\n')}`);
  }
  const diagrams = groups('diagram');
  for (const ps of diagrams) {
    const { index, excerpt } = ps[0].scope;
    const which = index === null || index === undefined ? 'A diagram' : `Diagram ${index + 1}`;
    parts.push(`${which} in your reply can’t be read (it starts “${String(excerpt ?? '').split('\n')[0]}”):\n${lines(ps)}`);
  }
  if (diagrams.length) todo.push('Reply with a corrected version of each diagram, briefly, so the person can read it.');
  const reply = of('reply').filter((p) => !SHOULD_BE_BLOCK.has(p.code) && !PICTURE_CODES.has(p.code));
  if (reply.length) parts.push(`In your reply:\n${lines(reply)}`);
  if (reply.length) todo.push('If the person needs the part it affected, reply with a corrected version, briefly.');
  const picture = pictureLint(problems);
  parts.push(...picture.parts);
  todo.push(...picture.todo);
  const shape = of('reply').filter((p) => SHOULD_BE_BLOCK.has(p.code));
  if (shape.length) parts.push(`Your reply should have been a block:\n${lines(shape)}`);
  const maybeAgents = shape.some((p) => MAYBE_AGENTS.has(p.code));
  if (shape.some((p) => !MAYBE_AGENTS.has(p.code))) todo.push('Show that block now with show_block, built from what you wrote.');
  if (maybeAgents)
    todo.push(
      'For the questions or options: if they’re for the person, show their block now with show_block, built from what you wrote. If they’re for another agent, show no block for them, as only the person answers one: put the same words in your reply instead, @-mentioning that agent, in one reply.',
    );
  const apps = groups('app');
  for (const ps of apps) parts.push(`Your app “${ps[0].scope.title ?? ps[0].scope.id}” (id ${ps[0].scope.id}) is shown, with these warnings:\n${lines(ps)}`);
  if (apps.length) todo.push('Fix each app with update_app.');
  const blocks = groups('block');
  for (const ps of blocks) parts.push(`Your block “${ps[0].scope.title ?? ps[0].scope.id}” (id ${ps[0].scope.id}):\n${lines(ps)}`);
  // Folded into another turn: it sits after that turn’s request and the room’s facts (formatMessage), so it points up.
  if (folded) return `[Postbox] Postbox checked your last reply, and found what to fix along with the request above.\n\n${[...parts, ...todo].join('\n\n')}`;
  if (!lintWantsReply(message))
    todo.push(`${maybeAgents ? 'Otherwise no' : 'No'} reply is needed: once you’ve made the changes, end your turn without writing anything.`);
  return `[Postbox] ${[...parts, ...todo].join('\n\n')}`;
}

/**
 * Whether a lint turn asks for a reply: a corrected diagram, or a corrected part of the reply. Otherwise it asks the
 * agent to end without writing, and Claude Code lets it (claude-code-args.mjs, quietTools; #2519). A reply that told in
 * words what a picture should show is fixed with tools, a picture and amend_message (visual-checks.mjs), so it asks none.
 * @param {{ problems?: Problem[] }} message
 */
export const lintWantsReply = (message) =>
  (message.problems ?? []).some((p) => p.scope.kind === 'diagram' || (p.scope.kind === 'reply' && !SHOULD_BE_BLOCK.has(p.code) && !PICTURE_CODES.has(p.code)));

// What a reply that should have been a block holds (#63). Each costs a lint turn, so they’re conservative: they look
// at how the reply ends, where options and questions are left for the person, and skip a turn that showed the block.
const SHOULD_BE_BLOCK = new Set(['options-in-prose', 'questions-in-prose', 'draft-in-prose', 'table-in-markdown']);
// Asking the person to pick: “pick one:”, “which do you…”, “would you rather…”. Not “we should pick one each”.
const PICK = /\b(?:pick|choose) one\s*[:?]|\bwhich (?:one|option|do you|would you)\b|\bwould you (?:rather|prefer)\b|\bor should I\b/i;
const DRAFT = /\b(?:draft|review|approve|looks? (?:good|right)|feedback|any changes)\b/i;
// Questions and options may be another agent’s to answer: a reply that names it without the @ isn’t addressed to it
// (#1695 skips only a mention), so the lint turn says a block is for the person, and what to do for an agent (#1721).
const MAYBE_AGENTS = new Set(['questions-in-prose', 'options-in-prose']);

/**
 * A reply that should have been a block (#63): it ends with options or questions in prose, hands over a long draft,
 * or has a long Markdown table. Agents slip back into prose over a long session, so this checks every reply. A turn
 * that showed the right block, or where the person asked for prose or Markdown, isn’t flagged. A reply to another
 * agent isn’t flagged for options, questions or a draft: those are that agent’s to answer, not the person’s (#1695).
 * @param {string} text  the reply @param {string[]} [shown]  the block types the turn showed
 * @param {string} [asked]  what the person last wrote
 * @param {{ toAgent?: boolean }} [opts]  toAgent: the reply is addressed to another agent
 * @returns {Problem[]}
 */
export function blockProblems(text, shown = [], asked = '', { toAgent = false } = {}) {
  if (/\b(?:markdown|prose|plain text)\b/i.test(asked)) return [];
  const prose = String(text ?? '')
    .replace(/^ {0,3}(`{3,}|~{3,})[\s\S]*?(^ {0,3}\1|$(?![\s\S]))/gm, ' ')
    .split('\n')
    .filter((l) => l.trim() && !/^\s*(?:#|>)/.test(l));
  const tail = prose.slice(-10);
  const asks = toAgent || shown.some((t) => ['choice', 'form', 'review', 'confirm'].includes(t));
  const numbered = tail.filter((l) => /^\s*\d+[.)]\s+\S/.test(l)).length;
  const bullets = tail.filter((l) => /^\s*[-*•]\s+\S/.test(l)).length;
  const questions = tail.filter((l) => /\?\W*$/.test(l)).length;
  const pick = PICK.test(tail.join('\n'));
  /** @type {Problem[]} */
  const out = [];
  const reply = { kind: 'reply' };
  // Questions first: a numbered list of questions is questions, not options.
  if (!asks && questions >= 3)
    out.push({
      code: 'questions-in-prose',
      message: `It ends with ${questions} questions in prose. If they’re for the person, ask them in a form block, one field per question.`,
      scope: reply,
    });
  else if (!asks && ((numbered >= 2 && (questions >= 1 || pick)) || (bullets >= 2 && pick)))
    out.push({
      code: 'options-in-prose',
      message: `It ends with options in a list. If they’re for the person, offer them as a choice block, so the person picks one with a click.`,
      scope: reply,
    });
  else if (!asks && prose.length >= 40 && DRAFT.test([...prose.slice(0, 3), ...prose.slice(-3)].join('\n')))
    out.push({
      code: 'draft-in-prose',
      message: `It hands over a draft of ${prose.length} lines as prose. Show it in a review block (format markdown), with a one-line reply.`,
      scope: reply,
    });
  if (!shown.includes('table')) {
    let rows = 0;
    let most = 0;
    for (const l of String(text ?? '').split('\n')) {
      rows = /^\s*\|.*\|\s*$/.test(l) ? (/^\s*\|[\s:|-]+\|\s*$/.test(l) ? rows : rows + 1) : 0;
      most = Math.max(most, rows);
    }
    // The header row is a row too.
    if (most - 1 >= 10)
      out.push({
        code: 'table-in-markdown',
        message: `It has a Markdown table of ${most - 1} rows. If the person would sort or filter it, show it as a table block with sortable columns.`,
        scope: reply,
      });
  }
  return out;
}

/**
 * The coined terms a reply used without defining them (server/lint.mjs). A term the person used themselves, such as
 * “distractor setting”, is theirs and needs no definition.
 * @param {string} text  @param {Record<string, { term: string }>} glossary  @param {Set<string>} [introduced]  see introducedTerms
 * @param {string} [said]  what the person wrote in the conversation (personSaid)
 * @returns {Problem[]}
 */
export function termProblems(text, glossary, introduced, said = '') {
  const theirs = (term) => {
    const words = term
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    // lint-allow regex: a glossary term's words, each escaped just above.
    return words[0] !== '' && new RegExp(`(^|[^\\p{L}\\p{N}])${words.join('\\s+')}(?![\\p{L}\\p{N}])`, 'u').test(said);
  };
  return lintTerms(text, glossary, introduced)
    .filter(({ term }) => !theirs(term))
    .map(({ term, key }) => ({
      code: 'undefined-term',
      message: `“${term}” isn’t defined.`,
      scope: { kind: 'term', term, key },
    }));
}

/**
 * Everything the person wrote in the conversation, in lower case, to match terms against.
 * @param {any[]} items
 */
export function personSaid(items) {
  return items
    .filter((it) => it.kind === 'user')
    .map((it) => String(it.text ?? ''))
    .join('\n')
    .toLowerCase();
}

const headings = (md) => [...String(md).matchAll(/^ {0,3}#{1,6}\s+(.+)$/gm)].map((m) => m[1]);
// lint-allow regex: tags is the callers' constant list. lint-allow tags: the words of a tag's text for a check, never HTML.
const tagText = (html, tags) => [...String(html).matchAll(new RegExp(`<(${tags})\\b[^>]*>([\\s\\S]*?)</\\1>`, 'gi'))].map((m) => m[2].replace(/<[^>]*>/g, ' '));

/**
 * Numbered references that need no definition: the person brought them up (“I think step 2 should show a
 * highlight”), or they label something on screen, as the title or a heading of a block or app in the conversation.
 * @param {any[]} items  the conversation’s items
 * @param {any[]} apps   its apps
 */
export function introducedTerms(items, apps) {
  const texts = [];
  for (const it of items) {
    if (it.kind === 'user') texts.push(it.text ?? '');
    if (it.kind !== 'block' || !it.valid || it.block.type === 'app') continue;
    const b = it.block;
    texts.push(b.title ?? '');
    for (const v of Object.values(b)) if (typeof v === 'string') texts.push(...headings(v));
    if (b.type === 'progress') texts.push(...b.steps.map((s) => s.label));
  }
  for (const app of apps) {
    texts.push(app.title ?? '');
    texts.push(...tagText(app.versions?.[app.current - 1]?.code ?? '', 'h[1-6]|title'));
  }
  return numberedTerms(texts.join('\n'));
}

// HTML elements an agent might write. Anything else in angle brackets (Promise<void>, <you>) is just text.
const HTML_TAGS = new Set(
  (
    'a abbr article aside audio b blockquote br button canvas caption center cite code col dd del details dfn div dl dt em ' +
    'figcaption figure font footer form h1 h2 h3 h4 h5 h6 header hr i iframe img input ins kbd label legend li link mark ' +
    'meta nav ol option p picture pre q s samp script section select small source span strong style sub summary sup svg ' +
    'table tbody td textarea tfoot th thead time tr u ul var video'
  ).split(' '),
);

/**
 * Raw HTML tags in a reply. Postbox shows HTML as text, so the person sees the tags; only <details> and
 * <summary>, without attributes, are rendered (as a disclosure that hides an answer).
 * @param {string} text
 * @returns {Problem[]}
 */
export function rawHtmlProblems(text) {
  const fenced = String(text ?? '')
    .replace(/^ {0,3}(`{3,}|~{3,})[\s\S]*?(^ {0,3}\1|$(?![\s\S]))/gm, ' ')
    .replace(/^(?: {4}|\t).*$/gm, ' ');
  // Code spans as the page reads them (#1659): a run pairs only with its own length, on its own line.
  const prose = mapCodeSpans(fenced, () => ' ').replace(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g, ' ');
  const found = new Set();
  for (const m of prose.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)(\s[^<>]*)?\/?>/g)) {
    const name = m[1].toLowerCase();
    if (!HTML_TAGS.has(name)) continue;
    if ((name === 'details' || name === 'summary') && !m[2]?.trim()) continue;
    found.add(`<${name}${m[2]?.trim() && (name === 'details' || name === 'summary') ? ' …' : ''}>`);
  }
  if (!found.size) return [];
  const tags = [...found].slice(0, 6).join(', ');
  return [
    {
      code: 'raw-html',
      message: `It has raw HTML (${tags}). Postbox shows HTML as text, so the person sees the tags. Only <details> and <summary>, without attributes, are rendered, to hide an answer; use Markdown for everything else.`,
      scope: { kind: 'reply' },
    },
  ];
}
