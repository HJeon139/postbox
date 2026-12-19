// The mock agent: a scripted stand-in for a real model, so Postbox runs offline and the demo can show
// every block and every error state on demand. It uses the same adapter interface a real model will.
//
// Each persona has scripts chosen by keywords in your message (see SCRIPTS below) and handlers for the
// events it receives: your block answers, app events, wake-ups, lint results and failed app checks.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { cutText } from '../../shared/text-parts.mjs';
import { HarnessEvents } from '../harness-events.mjs';
import { brokenMapApp, dashboardApp, explorerApp, layoutApp, walkthroughApp } from '../mock/apps.mjs';
import { explainer } from './mock-explainer.mjs';
import { citationFix, fasterParser } from './mock-ledger.mjs';
import { replayShowcase } from './mock-showcase.mjs';

// POSTBOX_MOCK_SPEED scales every pause: 1 is a natural pace, 0.2 is fast. It’s read on each pause, so a demo can change it.
const speed = () => Number(process.env.POSTBOX_MOCK_SPEED ?? 1);

export class MockAdapter {
  name = 'mock';
  /** As Claude Code’s, so a mock agent is told when Postbox’s tools changed (tools-changed.mjs). */
  toolsReload = 'Load them again before you use them.';
  constructor() {
    this.memory = new Map();
  }

  async deliver(session, given, ctx) {
    // The plain message the turn answers, which its scripts read (ctx.plain): an input’s batch since #1427.
    const message = ctx.plain ?? given;
    const mem = this.memory.get(session.id) ?? {};
    this.memory.set(session.id, mem);
    ctx.checkpoint?.({ mock: session.id });
    const a = kit(ctx, session, mem);
    // In a topic thread, any mock agent answers the side question and can summarize it back. It answers there from its
    // one session in the conversation (#228), so what says it’s a topic thread is where the turn speaks.
    const topic = ctx.thread?.kind === 'topic';
    if (topic && message.kind === 'notice' && /Summarize this topic thread/.test(message.text)) await topicSummary(a);
    else if (topic && message.kind === 'user') await topicReply(a);
    else if (!(await replayShowcase(message, a, session, ctx)))
      await (Object.hasOwn(HANDLERS, session.handle) ? HANDLERS[session.handle] : HANDLERS.default)(message, a, mem, session);
    a.grow(message);
  }

  dispose(session) {
    this.memory.delete(session.id);
  }
}

function kit(ctx, session, mem) {
  const sleep = (ms) =>
    new Promise((resolve, reject) => {
      if (ctx.signal.aborted) return reject(abortError());
      const t = setTimeout(resolve, ms * speed());
      ctx.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(t);
          reject(abortError());
        },
        { once: true },
      );
    });
  let n = 0;
  mem.ctx ??= session.ctx ?? 4;
  // Its scripts report through the harness-event contract, as every backend does (server/harness-events.mjs).
  const emit = new HarnessEvents(ctx).event;
  return {
    sleep,
    async think(ms = 700) {
      emit({ kind: 'status', state: 'think' });
      await sleep(ms);
    },
    async say(text, { cps = 260 } = {}) {
      // Stream a few words at a time, the way a model does.
      const parts = text.match(/\S+\s*|\s+/g) ?? [];
      for (let i = 0; i < parts.length; i += 3) {
        const chunk = parts.slice(i, i + 3).join('');
        emit({ kind: 'text', text: chunk, block: 'reply' });
        await sleep((chunk.length / cps) * 1000);
      }
    },
    async tool(label, ms = 500, { fail = false, who = null } = {}) {
      const id = `t${++n}`;
      emit({ kind: 'tool_call', id, name: label, label, who });
      await sleep(ms);
      emit({ kind: 'tool_result', id, isError: fail, ms });
    },
    /** Thinks out loud, as summarized thinking streams: a glimpse while it runs, then a step in the list. */
    async thinkAloud(text, ms = 900) {
      const block = `th${++n}`;
      const words = text.split(' ');
      for (let i = 0; i < words.length; i += 4) {
        emit({ kind: 'thinking', text: `${i ? ' ' : ''}${words.slice(i, i + 4).join(' ')}`, block });
        await sleep(ms / Math.ceil(words.length / 4));
      }
      emit({ kind: 'thinking_end', block });
    },
    /** A call Claude Code refuses without asking: the step shows refused, and Postbox draws a card. */
    async refused({ label, tool, input, reason, reasonType, who = null }, ms = 400) {
      const id = `t${++n}`;
      emit({ kind: 'tool_call', id, name: tool, input, label, who, final: true });
      await sleep(ms);
      emit({ kind: 'refused', id, tool, input, reason, reasonType });
      emit({ kind: 'tool_result', id, isError: true, text: reason, ms });
    },
    /**
     * Writes a file for real, reporting the call as Claude Code does (the Write tool, with the file’s contents
     * before), so the work ledger (#132) records it. Only the demo’s own folders are written.
     */
    async write(path, content, { label = `Wrote ${path.replace(/^.*\//, '')}`, who = null, ms = 300 } = {}) {
      const id = `t${++n}`;
      emit({ kind: 'tool_call', id, name: 'Write', input: { file_path: path, content }, label, who, final: true });
      const before = await readFile(path, 'utf8').catch(() => null);
      await sleep(ms);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      emit({ kind: 'tool_result', id, text: 'ok', result: who ? null : { type: before === null ? 'create' : 'update', originalFile: before }, ms });
    },
    /** A file read, reported as Claude Code reports a Read call, so the work ledger lists it (#195). */
    async read(path, { label = `Read ${path.replace(/^.*\//, '')}`, who = null, ms = 200 } = {}) {
      const id = `t${++n}`;
      emit({ kind: 'tool_call', id, name: 'Read', input: { file_path: path }, label, who, final: true });
      await sleep(ms);
      emit({ kind: 'tool_result', id, text: 'ok', ms });
    },
    /** A command, as Claude Code reports one. Nothing runs: the output is the script’s. */
    async run(command, { output = '', exit = 0, ms = 500, background = false, label = null, who = null } = {}) {
      const id = `t${++n}`;
      const name = label ?? `Ran ${cutText(command, 60)}`;
      emit({ kind: 'tool_call', id, name: 'Bash', input: { command, ...(background ? { run_in_background: true } : {}) }, label: name, who, final: true });
      await sleep(ms);
      if (exit) emit({ kind: 'tool_result', id, isError: true, text: `Exit code ${exit}\n${output}`, result: `Error: Exit code ${exit}\n${output}`, ms });
      else {
        const result = { stdout: background ? '' : output, stderr: '', interrupted: false, ...(background ? { backgroundTaskId: `b${n}` } : {}) };
        emit({ kind: 'tool_result', id, text: output, result, ms });
      }
    },
    folder: ctx.project?.folder ?? null,
    status: (p) => ctx.status(p),
    /** Asks you, as a real agent in “ask” mode does before a risky tool call. */
    ask: (req) => ctx.askPermission(req),
    ctxTo(pct) {
      mem.ctx = pct;
      ctx.status({ ctx: pct });
    },
    grow(message) {
      mem.ctx = Math.min(96, mem.ctx + Math.max(1, Math.round(JSON.stringify(message).length / 400)));
      ctx.status({ ctx: mem.ctx });
    },
    sources: (list) => ctx.sources(list),
    compaction: (c) => ctx.compaction(c),
    t: ctx.tools,
    /** Ends an exchange as the room guide asks: a 👍 on the agent’s message, and no reply, which would wake it again. */
    react(m) {
      return ctx.tools.react({ id: m.itemId, emoji: '👍' });
    },
    block(b) {
      return ctx.tools.show_block({ block: { version: 1, ...b } });
    },
    update(b) {
      return ctx.tools.update_block({ block: { version: 1, ...b } });
    },
  };
}

function abortError() {
  return Object.assign(new Error('Stopped'), { name: 'AbortError' });
}
const has = (text, re) => re.test(String(text ?? '').toLowerCase());
/** An agent’s thanks for an answer, which the mock ends the exchange on with a reaction (#1523). */
const thanked = (m) => m.kind === 'agent' && /^thanks\b/im.test(String(m.text ?? ''));

// ── Persona scripts ─────────────────────────────────────────────────────────────────────

const HANDLERS = {
  async librarian(m, a, mem) {
    if (m.kind === 'event') return librarianEvent(m.event, a, mem);
    if (m.kind === 'lint') return defineAll(m, a);
    if (m.kind === 'app-check') return;
    if (thanked(m)) return a.react(m);
    if (m.kind === 'agent') {
      await a.think(300);
      return a.say(`Thanks ${String(m.from).replace('@', '')}, noted.`);
    }
    const text = m.text ?? m.note ?? '';
    if (has(text, /every (kind of )?block|catalog|tour/)) return catalogTour(a);
    if (has(text, /explor|search|asset|passage/)) return assetExplorer(a, mem);
    await a.think(500);
    await a.say(
      'I can build you an explorer for this conversation’s assets, walk you through every block I can send, or answer questions about your notes. Try “Build me an explorer for these assets”.',
    );
  },

  async researcher(m, a, mem) {
    if (m.kind === 'lint') return defineAll(m, a);
    if (m.kind === 'event') {
      if (m.event.action === 'stuck') {
        await a.think(400);
        return a.say(
          'No problem. The trick in exercise 2 is that one observation only tells you half of the comparison. Before acting, name what’s still missing: *“I still need the year for Middlemarch.”* Then the next action follows from that thought.',
        );
      }
      const chosen = m.event.values?.selected ?? [];
      await a.think(600);
      return a.say(
        `Good choice. I’ll start with ${chosen.length > 1 ? `**${chosen.length} papers**` : 'that paper'} and keep each walkthrough short, with a picture you can change. Ask me to “explain ReAct” whenever you’re ready.`,
      );
    }
    if (m.kind === 'agent') return researcherReply(m, a, mem);
    const text = m.text ?? '';
    if (has(text, /edition/)) {
      await a.tool('read books/manifest.json', 400);
      return a.say(
        'All six books are Project Gutenberg plain-text editions. Three have more than one edition in the folder, so we should pick one each:\n\n- *Middlemarch*: keep the 1874 one-volume text; drop the serial parts.\n- *Emma* and *Persuasion*: keep the editions with chapter headings intact.\n\nPlain text has no page numbers, so I suggest we keep **chapter and character offsets** per passage instead. They survive re-chunking.',
      );
    }
    if (has(text, /citation script/)) return citationFix(a);
    if (has(text, /faster parser/)) return fasterParser(a);
    if (has(text, /walk me through|out loud|narrat/)) return walkthrough(a);
    if (has(text, /explain|react|reason/)) return explainer(a, text);
    if (has(text, /paper|memory|read/)) return paperChoice(a);
    await a.think(500);
    await a.say('I read papers and explain them with a picture you can change. Try “Explain ReAct with something I can try”.');
  },

  async indexer(m, a, mem, _se) {
    if (m.kind === 'lint') return defineAll(m, a);
    if (m.kind === 'app-check') return fixApp(m, a);
    if (m.kind === 'event') {
      if (m.event.blockId === 'dupes') {
        await a.tool('index.remove 14 passages', 600);
        return a.say(
          m.event.action === 'confirm' ? 'Removed the 14 duplicate passages from both indexes. The source files are untouched.' : 'Kept them. Nothing changed.',
        );
      }
      return a.say('Noted.');
    }
    if (m.kind === 'wake') {
      await a.tool('index.status', 400);
      return a.say(`I’m back, as planned (“${m.note}”). The embedding run finished cleanly, and every sample query returned results.`);
    }
    if (m.kind === 'agent') return indexerReply(m, a, mem);
    if (m.kind === 'notice' && /refused before: try it again/.test(m.text ?? '')) return tidyRetry(a);
    if (m.kind === 'notice') {
      await a.think(300);
      return a.say('Understood. I’ll carry on without that.');
    }
    const text = m.text ?? '';
    if (m.retry) {
      await a.think(500);
      return a.say(
        'Retrying. This time the model answered: the BM25 index for *Middlemarch*, *Emma* and *Persuasion* is rebuilt without prefaces, and the embeddings are queued.',
      );
    }
    if (has(text, /fail|preface|rebuild/)) return failingReply(a);
    if (has(text, /tidy/)) return tidyWorkspace(a);
    if (has(text, /cache|clean/)) return cleanCache(a);
    if (has(text, /pipeline/)) return pipelineDiagram(a);
    if (has(text, /timeline|broken|invalid/)) return brokenBlocks(a);
    if (has(text, /map/)) return brokenMap(a, mem);
    if (has(text, /dashboard|chart/)) return dashboard(a, mem);
    if (has(text, /quote|citation|teammate/)) return proposeCiter(a);
    if (has(text, /later|schedule|remind/)) return scheduleLater(a);
    if (has(text, /ping|loop|edition/)) return askResearcher(a);
    if (has(text, /duplicate|dupes|remove/)) return confirmDupes(a);
    if (has(text, /caption/)) {
      await a.tool('grep “[Illustration” books/*.txt', 400);
      return a.say('Done: illustration captions are dropped from both indexes. That removed 212 passages, mostly from *Emma* and *Moby-Dick*.');
    }
    if (has(text, /index|build|shelf|embed/)) return indexShelf(a, mem);
    await a.think(400);
    await a.say('I build and maintain the search indexes. Try “Index the shelf”, “Show me a dashboard”, or “Rebuild without the prefaces”.');
  },

  async critic(m, a, mem) {
    if (m.kind === 'lint') return defineAll(m, a);
    if (m.kind === 'event') return criticRevise(m.event, a, mem);
    if (m.kind === 'app-check') return;
    if (thanked(m)) return a.react(m);
    if (m.kind === 'agent') {
      await a.think(300);
      return a.say(`Thanks ${String(m.from).replace('@', '')}, noted.`);
    }
    const text = m.text ?? '';
    // Asked about what another agent wrote, which its history cut: it reads the whole of it first (#109).
    const cut = [...(m.context ?? []).join('\n').matchAll(/read_message \{ id: "([^"]+)" \}/g)].at(-1)?.[1];
    if (cut && has(text, /\b(?:wrote|reply|draft|message)\b/)) return criticReadsInFull(a, cut);
    if (has(text, /review|spec|schema|layout/)) return criticReview(a, mem);
    await a.think(400);
    await a.say('Send me a spec, some code or a layout and I’ll review it with you line by line. Try “Review my search schema”.');
  },

  async default(m, a) {
    if (m.kind === 'lint') return defineAll(m, a);
    if (thanked(m)) return a.react(m);
    await a.think(500);
    await a.say(
      m.kind === 'agent'
        ? `Thanks ${String(m.from).replace('@', '')}. I’ve noted that.`
        : 'I’m a new agent running on the mock backend, so my replies are scripted. To use a real model, pick a backend such as Claude Code for an agent in the new-agent sheet.',
    );
  },
};

async function defineAll(m, a) {
  // A diagram the linter found too small to read: redraw it top to bottom, in two parts.
  if (m.diagrams?.length) await redrawPipeline(a);
  // The linter found terms this agent used but never defined; define them quietly.
  const known = {
    'observation-budget':
      'A cap on how many tool observations an agent keeps in full before summarizing older ones, so long runs don’t fill the context window.',
    'context-compaction':
      'Summarizing an agent’s older context so a long run fits its context window. Postbox shows each compaction as a divider you can expand.',
  };
  for (const t of m.undefinedTerms ?? []) {
    await a.sleep(150);
    a.t.define_term({ term: t.term, key: t.key, definition: known[t.key] ?? `${t.term}: a name used in this thread for a specific step or requirement.` });
  }
}

// ── @librarian ───────────────────────────────────────────────────────────────────────────

async function assetExplorer(a, mem) {
  await a.think(700);
  await a.tool('list_assets', 300);
  await a.tool('search_assets “hope after loss”', 400);
  await a.say(
    'Here’s an explorer over this conversation’s text assets. It runs two searches at once, **lexical** (BM25, exact words) and **semantic** (meaning, from a stub until your own index is connected), and labels which one found each passage. Any asset an agent here writes is searched too. Tick the passages you want and send them back to me.',
  );
  a.t.show_app({
    id: 'asset-explorer',
    title: 'Asset explorer',
    code: explorerApp(),
    permissions: ['assets.search', 'assets.list'],
    fallback: 'Asset explorer: an interactive search across this conversation’s assets. Open Postbox to use it.',
  });
  mem.explorer = 1;
}

async function librarianEvent(ev, a, _mem) {
  if (ev.blockId === 'asset-explorer' && ev.action === 'use-passages') {
    await a.think(800);
    await a.tool(`read_asset ${ev.values.passages.length} passages`, 500);
    await a.say(
      'Good picks. Some came from exact matches on your words, and at least one surfaced only through meaning, which suggests the idea runs wider than the vocabulary you searched with.\n\nI’ve added a filter by asset in **v2**, so you can keep a search to one note.',
    );
    a.t.update_app({ id: 'asset-explorer', code: explorerApp({ withAssets: true }), summary: 'adds a filter by asset' });
    return;
  }
  await a.think(500);
  const replies = {
    'start-book': 'Noted. I’ll plan around that book first.',
    'passage-kinds': 'Got it. I’ll weight those kinds of passage when I suggest readings.',
    plan: 'Saved your reading plan. I’ll send the first session on the start date.',
    'title-pages': 'Retrying the one that failed.',
    'book-card': 'On it.',
    'letter-table': 'Opening that passage in the explorer.',
  };
  await a.say(replies[ev.blockId] ?? 'Noted.');
}

async function catalogTour(a) {
  await a.think(600);
  await a.say('Here’s one of each block in the catalog. Everything below is live: answer any of them and I’ll get the event.');
  a.block({
    id: 'start-book',
    type: 'choice',
    title: 'Which book should we start with?',
    fallback: 'Which book should we start with: Middlemarch, Persuasion or Walden? Reply in the chat.',
    options: [
      { id: 'middlemarch', label: 'Middlemarch' },
      { id: 'persuasion', label: 'Persuasion' },
      { id: 'walden', label: 'Walden' },
    ],
    other: { label: 'Something else', placeholder: 'Another book' },
  });
  await a.sleep(250);
  a.block({
    id: 'passage-kinds',
    type: 'choice',
    title: 'Which kinds of passage interest you?',
    fallback: 'Which kinds of passage interest you: letters, dialogue, landscape, endings or openings?',
    multiple: true,
    max: 3,
    options: [
      { id: 'letters', label: 'Letters' },
      { id: 'dialogue', label: 'Dialogue' },
      { id: 'landscape', label: 'Landscape' },
      { id: 'endings', label: 'Endings' },
      { id: 'openings', label: 'Openings' },
    ],
  });
  await a.sleep(250);
  a.block({
    id: 'plan',
    type: 'form',
    title: 'Set up your reading plan',
    fallback: 'Tell me a plan name, pages per day (5–200), a pace, a start date, and whether you want reminders.',
    submitLabel: 'Save plan',
    fields: [
      { id: 'name', label: 'Plan name', kind: 'text', required: true, placeholder: 'Autumn with Eliot' },
      { id: 'pages', label: 'Pages per day', kind: 'number', min: 5, max: 200, required: true },
      {
        id: 'pace',
        label: 'Pace',
        kind: 'select',
        options: [
          { id: 'steady', label: 'Steady' },
          { id: 'sprint', label: 'Sprint' },
          { id: 'slow', label: 'Slow and close' },
        ],
        default: 'steady',
      },
      { id: 'start', label: 'Start date', kind: 'date', help: 'Your first reading day' },
      { id: 'remind', label: 'Remind me on the morning of each session', kind: 'toggle', default: true },
      { id: 'notes', label: 'Anything else?', kind: 'longtext', maxLength: 2000, help: 'Optional. Markdown is fine.' },
    ],
  });
  await a.sleep(250);
  const books = ['Middlemarch', 'Persuasion', 'Emma', 'Walden', 'Moby-Dick', 'Dubliners'];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  a.block({
    id: 'letter-table',
    type: 'table',
    title: 'Passages that mention a letter',
    fallback: '200 passages that mention a letter, highest score first. Ask me for the list as text.',
    columns: [
      { id: 'book', label: 'Book', sortable: true },
      { id: 'chapter', label: 'Chapter', kind: 'number', sortable: true },
      { id: 'words', label: 'Words', kind: 'number', sortable: true },
      { id: 'score', label: 'Score', kind: 'number', sortable: true },
    ],
    rows: Array.from({ length: 200 }, (_, i) => ({
      id: `r${i + 1}`,
      cells: {
        book: books[Math.floor(rnd() * books.length)],
        chapter: 1 + Math.floor(rnd() * 60),
        words: 120 + Math.floor(rnd() * 900),
        score: +(9.6 - i * 0.041).toFixed(2),
      },
    })),
    rowAction: { id: 'open', label: 'Open' },
  });
  await a.sleep(250);
  const steps = ['Middlemarch', 'Persuasion', 'Walden', 'Moby-Dick', 'Emma'];
  const prog = (states, _detail) => ({
    id: 'title-pages',
    type: 'progress',
    title: 'Fetch title pages',
    fallback: 'Fetching title pages for five books.',
    steps: steps.map((s, i) => ({
      id: `s${i}`,
      label: s,
      state: states[i],
      ...(states[i] === 'failed' ? { detail: 'That address isn’t on the allowed list, so I skipped it.' } : {}),
      ...(states[i] === 'done' ? { duration: `${(0.8 + i * 0.1).toFixed(1)} s` } : {}),
    })),
  });
  a.block(prog(['running', 'pending', 'pending', 'pending', 'pending']));
  await a.sleep(250);
  a.block({
    id: 'book-card',
    type: 'card',
    title: 'Middlemarch',
    fallback: 'Middlemarch, by George Eliot (1871–72): 2,514 passages, indexed today.',
    facts: [
      { label: 'Author', value: 'George Eliot' },
      { label: 'Published', value: '1871–72, in eight parts' },
      { label: 'Passages', value: '2,514' },
      { label: 'Indexed', value: 'Today' },
    ],
    actions: [
      { id: 'open', label: 'Open in explorer' },
      { id: 'reindex', label: 'Re-index' },
      { id: 'chapters', label: 'Show chapters' },
    ],
  });
  await a.sleep(250);
  a.block({
    id: 'dupes-tour',
    type: 'confirm',
    title: 'Remove 14 duplicate passages?',
    fallback: 'I can remove 14 duplicate passages from the index. Reply “yes” to remove them.',
    statement:
      'This deletes 14 passages from both the lexical and semantic indexes. The source books in `~/books` aren’t touched, and **Re-index** brings the passages back.',
    confirmLabel: 'Remove 14 passages',
    cancelLabel: 'Keep them',
  });
  await a.sleep(250);
  a.block({
    id: 'title-page',
    type: 'image',
    title: 'Title page, first edition',
    fallback: 'The title page of Middlemarch, book one, 1871.',
    src: `${process.env.POSTBOX_ORIGIN ?? 'http://127.0.0.1:4173'}/media/middlemarch-title.svg`,
    alt: 'The title page of Middlemarch: A Study of Provincial Life, by George Eliot, book one, published by William Blackwood and Sons in 1871.',
    caption: 'Served by Postbox, an allowed origin.',
  });
  await a.sleep(250);
  a.block({
    id: 'schema',
    type: 'code',
    title: 'passage.schema.json',
    fallback: 'The passage schema: book_id, chapter, start, end, tokens, skip.',
    language: 'json',
    filename: 'passage.schema.json',
    // lint-allow quotes: JSON shown in a code block.
    code: '{\n  "book_id": "middlemarch",\n  "chapter": 20,\n  "start": 18342, "end": 20871,\n  "tokens": 512,\n  "skip": false\n}',
  });
  // The progress list moves on, updated in place by id.
  const seq = [
    ['done', 'running', 'pending', 'pending', 'pending'],
    ['done', 'done', 'running', 'pending', 'pending'],
    ['done', 'done', 'failed', 'running', 'pending'],
    ['done', 'done', 'failed', 'done', 'running'],
    ['done', 'done', 'failed', 'done', 'done'],
  ];
  for (const st of seq) {
    await a.sleep(900);
    a.update(prog(st));
  }
  await a.say('\n\nThat’s every catalog block except **review** and **app**, which have their own demos: ask the critic for a review, or me for an explorer.');
}

// ── @researcher ──────────────────────────────────────────────────────────────────────────

async function paperChoice(a) {
  await a.tool('arxiv.search “agent memory”', 800);
  await a.say('I found 11 papers on agent memory. Four are worth a walkthrough; the rest repeat their ideas.');
  a.block({
    id: 'papers',
    type: 'choice',
    title: 'Which papers should I walk through first?',
    prompt: 'Pick up to three. I’ll do them in the order you choose.',
    multiple: true,
    max: 3,
    fallback: 'Which papers should I walk through first: ReAct, Reflexion, MemGPT or Lost in the Middle? Pick up to three.',
    options: [
      { id: 'react', label: 'ReAct' },
      { id: 'reflexion', label: 'Reflexion' },
      { id: 'memgpt', label: 'MemGPT' },
      { id: 'lost', label: 'Lost in the Middle' },
    ],
    submitLabel: 'Send choices',
  });
}

async function researcherReply(m, a, mem) {
  if (thanked(m)) return a.react(m);
  await a.think(700);
  if (/loop|again|ping/i.test(m.text)) {
    mem.pings = (mem.pings ?? 0) + 1;
    return a.say(`Checked. ${mem.pings <= 10 ? '@indexer can you confirm the edition list once more?' : 'That settles it.'}`);
  }
  await a.tool('read books/emma.txt', 400);
  await a.say(
    'The *Middlemarch* and *Persuasion* prefaces are marked by their headings, but the *Emma* preface is headed “Introduction”, so it slips through. Treat “Introduction” as a preface too.',
  );
}

// ── @indexer ─────────────────────────────────────────────────────────────────────────────

async function indexShelf(a, _mem) {
  await a.think(500);
  await a.tool('read books/manifest.json', 300);
  await a.tool('grep “edition” books/*.txt', 500);
  await a.tool('read books/middlemarch.txt', 400);
  await a.say('Found the duplicate editions and set them aside. Building now. This list updates as I go:');
  const steps = [
    ['bm25', 'Build the BM25 index'],
    ['split', 'Split into 512-token passages'],
    ['embed', 'Embed passages'],
    ['manifest', 'Write the manifest'],
    ['check', 'Check 20 sample queries'],
  ];
  const prog = (k, detail = {}) => ({
    id: 'index-shelf',
    type: 'progress',
    title: 'Index the shelf',
    fallback: 'Indexing the shelf: BM25, passages, embeddings, manifest, sample queries.',
    steps: steps.map(([id, label], i) => ({
      id,
      label,
      state: i < k ? 'done' : i === k ? 'running' : 'pending',
      ...(detail[id] ? { detail: detail[id] } : {}),
      ...(i < k ? { duration: ['12.4 s', '48 s', '6 min', '0.4 s', '3 s'][i] } : {}),
    })),
  });
  a.block(prog(0));
  await a.tool('bm25 build --books 6', 1200);
  a.update(prog(1, { bm25: '6 books, 7,653 passages' }));
  a.status({ subagents: [{ name: 'chunker', state: 'gen', ctx: 22, doing: 'splitting Persuasion' }] });
  await a.tool('split passages', 900);
  a.update(prog(2, { bm25: '6 books, 7,653 passages' }));
  a.status({
    subagents: [
      { name: 'chunker', state: 'gen', ctx: 30, doing: 'splitting Emma' },
      { name: 'embedder', state: 'tool', ctx: 31, doing: 'batch 14 of 31' },
    ],
  });
  a.ctxTo(78);
  for (let b = 12; b <= 14; b++) await a.tool(`index.embed batch ${b}`, 700);
  a.compaction({
    kept: 38000,
    total: 180000,
    summary:
      '**Kept:** the edition decisions (1874 *Middlemarch*; the chapter-headed *Emma* and *Persuasion*), the passage format (512 tokens, 64 overlap, chapter and character offsets), and the open question about prefaces.\n\n**Dropped:** the full grep output, early BM25 parameter experiments, and the raw manifest.',
  });
  a.ctxTo(30);
  await a.say('Context was getting full, so it was compacted; the divider above shows what I kept. ');
  a.status({ subagents: [{ name: 'embedder', state: 'tool', ctx: 40, doing: 'batch 31 of 31' }] });
  await a.tool('index.embed batch 31', 900);
  a.update(prog(3, { bm25: '6 books, 7,653 passages' }));
  a.status({ subagents: [] });
  await a.tool('write manifest.json', 300);
  a.update(prog(4, { bm25: '6 books, 7,653 passages' }));
  await a.tool('run 20 sample queries', 800);
  a.update(prog(5, { bm25: '6 books, 7,653 passages' }));
  await a.say('Done. Every sample query returned results. One open question: @researcher which editions have their prefaces marked?');
}

async function indexerReply(m, a, _mem) {
  await a.think(500);
  if (/confirm the edition/i.test(m.text))
    return a.say('Confirmed again: the 1874 *Middlemarch* and the chapter-headed *Emma* and *Persuasion*. @researcher please check once more, in a loop.');
  // Named without @, as the guide asks when it needn’t act; the thanks goes back, and the researcher reacts (#1523).
  await a.say(`Thanks, ${String(m.from).replace(/^@/, '')}. I’ll treat “Introduction” as a preface and rebuild those three books.`);
}

async function failingReply(a) {
  await a.think(500);
  await a.tool('read books/middlemarch.txt', 300);
  await a.say('Rebuilding the BM25 index for *Middlemarch*, *Emma* and ');
  await a.sleep(700);
  throw Object.assign(new Error('timeout'), {
    userMessage: 'This reply stopped partway. The model didn’t respond for 60 seconds. Your message is saved, so Retry sends it again.',
  });
}

async function brokenBlocks(a) {
  await a.think(400);
  await a.say('Here’s the timeline:');
  const blocks = [
    {
      id: 'chapters-1',
      type: 'timeline',
      title: 'Chapters by book',
      fallback: 'Chapters by length: Moby-Dick 135, Middlemarch 86, Emma 55, Persuasion 24, Walden 18.',
      items: [{ book: 'Moby-Dick', chapters: 135 }],
    },
    {
      id: 'rebuild-steps',
      type: 'progress',
      version: 3,
      title: 'Rebuild steps',
      fallback: 'Steps: drop prefaces (done), rebuild BM25 (running), re-embed 3 books (waiting).',
      steps: [],
      lanes: 2,
    },
    {
      id: 'pick-book',
      type: 'choice',
      title: 'Pick a book',
      fallback: 'Which book should I rebuild first: Middlemarch, Emma or Persuasion? Reply in the chat.',
      options: [{ id: 'mm', label: 'Middlemarch' }, { id: 'emma' }, { id: 'pers', label: 'Persuasion' }],
    },
  ];
  // Invalid blocks are refused outright (#1319), so the agent says in words what each refused one held.
  const refused = blocks.filter((b) => a.block(b)?.ok === false);
  if (refused.length) await a.say(`\n${refused.map((b) => `${b.title} wasn’t shown, so in words: ${b.fallback}`).join('\n\n')}`);
}

async function brokenMap(a, _mem) {
  await a.think(500);
  await a.say('And the shelf map, with the new chapter counts:');
  a.t.show_app({ id: 'shelf-map', title: 'Shelf map', code: brokenMapApp(), permissions: ['assets.list'], fallback: 'Shelf map: assets by passage count.' });
}

async function dashboard(a, _mem) {
  await a.think(600);
  await a.tool('list_assets', 300);
  await a.say('Here’s a dashboard of the assets, built from the chart kit.');
  a.t.show_app({
    id: 'asset-dashboard',
    title: 'Asset dashboard',
    code: dashboardApp(),
    permissions: ['assets.list'],
    fallback: 'Asset dashboard: passages per asset, how passages matched, and themes by book.',
  });
}

async function fixApp(m, a) {
  await a.think(500);
  if (m.appId === 'asset-dashboard') {
    a.t.update_app({ id: 'asset-dashboard', code: dashboardApp({ fixed: true }), summary: 'fixes the table overflowing at phone width' });
  }
}

async function proposeCiter(a) {
  await a.think(600);
  await a.say(
    'I can check quotes against the notes in this conversation, but some of your notes quote other editions online, and I can’t fetch web pages. This will keep coming up, so I’d suggest a teammate for it:',
  );
  a.t.propose_agent({
    handle: 'citer',
    description: 'Checks every quoted passage against its source, in the conversation’s assets or on the web, and flags any that don’t match.',
    instructions: 'Check each quote against its source. Report the exact mismatch and the edition you checked. Don’t rewrite the person’s notes.',
    tools: ['web.fetch'],
  });
}

async function scheduleLater(a) {
  await a.think(400);
  a.t.schedule_wake({ in_minutes: 1, note: 'Check the embedding run' });
  await a.say('I’ll check back in a minute, when the embedding run should be done.');
}

async function askResearcher(a) {
  await a.think(400);
  await a.say('I’ll ask. @researcher can you confirm the edition list? Please check it again, in a loop, until we agree.');
}

async function confirmDupes(a) {
  await a.tool('index.find-duplicates', 700);
  await a.say('I found 14 passages that appear twice, from the duplicate *Emma* edition.');
  a.block({
    id: 'dupes',
    type: 'confirm',
    title: 'Remove 14 duplicate passages?',
    fallback: 'I can remove 14 duplicate passages from the index. Reply “yes” to remove them.',
    statement:
      'This deletes 14 passages from both the lexical and semantic indexes. The source books in `~/books` aren’t touched, and **Re-index** brings the passages back.',
    confirmLabel: 'Remove 14 passages',
    cancelLabel: 'Keep them',
  });
}

// ── @critic ──────────────────────────────────────────────────────────────────────────────

const SCHEMA_V1 = `# Search schema

## Passages
Each passage keeps its \`book_id\`, chapter and character offsets.
Embeddings are stored per chapter.
Passages are 1,024 tokens with no overlap.

## Books
Every book has a title, author, year and edition.
Page numbers are stored for each passage.

## Search
Lexical search uses BM25 with default parameters.`;

const SCHEMA_V2 = `# Search schema

## Passages
Each passage keeps its \`book_id\`, chapter and character offsets.
Embeddings are stored per passage.
Passages are 512 tokens with 64 tokens of overlap, split on sentence boundaries.

## Books
Every book has a title, author, year and edition.
Each passage stores chapter and character offsets instead of page numbers.

## Search
Lexical search uses BM25 with default parameters.`;

const CHUNK_JS = `export function chunk(text, size = 1024) {
  const out = [];
  for (let i = 0; i < text.length; i += size) {
    out.push(text.slice(i, i + size));
  }
  return out;
}`;

async function criticReview(a, _mem) {
  await a.think(500);
  await a.tool('read schema.md', 300);
  await a.tool('read chunk.js', 300);
  await a.say('Comment on any line, then submit. Your comments stay drafts until you do. I’ll revise in place and show you the diff.');
  a.block({
    id: 'schema-review',
    type: 'review',
    title: 'schema.md',
    format: 'markdown',
    filename: 'schema.md',
    revision: 1,
    content: SCHEMA_V1,
    fallback: 'Review of schema.md: comment in the chat, quoting the line.',
  });
  a.block({
    id: 'chunk-review',
    type: 'review',
    title: 'chunk.js',
    format: 'code',
    language: 'js',
    filename: 'chunk.js',
    revision: 1,
    content: CHUNK_JS,
    fallback: 'Review of chunk.js: comment in the chat, quoting the line.',
  });
  await a.say('\nAnd the explorer layout I’d propose. Turn on review mode to pin comments to its parts:');
  a.t.show_app({ id: 'layout-proposal', title: 'Explorer layout', code: layoutApp(), permissions: [], fallback: 'A proposed layout for the asset explorer.' });
  a.block({
    id: 'layout-review',
    type: 'review',
    title: 'Explorer layout',
    format: 'app',
    appId: 'layout-proposal',
    fallback: 'Review of the explorer layout: comment in the chat.',
  });
}

/** Reads one cut item with read_message, as a real agent would, and quotes how it ends. */
async function criticReadsInFull(a, id) {
  a.status({ state: 'tool', currentStep: 'Reading a message in full' });
  await a.sleep(300);
  const r = a.t.read_message({ id });
  if (!r.ok) return a.say(r.message);
  await a.think(400);
  const last = r.message.trim().split('\n\n').at(-1);
  await a.say(`I read all of it, not only the start my history gave me. It ends:\n\n> ${last}`);
}

async function criticRevise(ev, a, _mem) {
  await a.think(800);
  if (ev.blockId !== 'schema-review' && ev.blockId !== 'chunk-review' && ev.blockId !== 'layout-review') return a.say('Noted.');
  if (ev.values.verdict === 'approve') return a.say('Approved. I’ll leave it as it is.');
  await a.tool('edit schema.md', 500);
  const comments = ev.values.comments ?? [];
  if (ev.blockId === 'schema-review') {
    const threads = comments.map((c) => {
      const resolvable = !/k1|tune|bm25|parameter/i.test(c.text);
      // The person’s comment is a thread on the block already (#1143): its threadId names it, and the revision
      // sends only the reply, which goes after what the person said (review-update.mjs).
      return {
        id: c.threadId,
        status: resolvable ? 'resolved' : 'open',
        comments: [
          {
            text: resolvable
              ? /overlap|sentence/i.test(c.text)
                ? 'Done: 64 tokens of overlap, split on sentence boundaries.'
                : /page|offset/i.test(c.text)
                  ? 'Done: chapter and character offsets replace page numbers.'
                  : 'Done, and I matched the chunker fix.'
              : 'Not changed yet. Defaults are a fair baseline until the 20 sample queries run; then we’ll know whether tuning helps.',
          },
        ],
      };
    });
    await a.update({
      id: 'schema-review',
      type: 'review',
      title: 'schema.md',
      format: 'markdown',
      filename: 'schema.md',
      revision: 2,
      content: SCHEMA_V2,
      previous: SCHEMA_V1,
      threads,
      fallback: 'Revised schema.md (v2).',
    });
    const open = threads.filter((t) => t.status === 'open').length;
    return a.say(
      `Revised \`schema.md\` in place. ${threads.length - open} of your ${threads.length} comment${threads.length === 1 ? ' is' : 's are'} resolved${open ? '; I left one open with my reasoning' : ''}.`,
    );
  }
  await a.say('Thanks. I’ll fold those into the next revision.');
}

// A command that needs your permission first, as a real agent in “ask” mode would.
async function cleanCache(a) {
  await a.tool('du -sh .cache/index', 400);
  await a.say('The index cache is 1.8 GB, and most of it is embeddings for editions we dropped. Clearing it needs your OK.');
  const answer = await a.ask({
    tool: 'Bash',
    summary: 'run a command: Clear the index cache',
    detail: 'rm -rf .cache/index/embeddings-old && du -sh .cache/index',
  });
  if (!answer.allow) return a.say('Left the cache as it is. Nothing was deleted.');
  await a.tool('Clear the index cache', 700);
  await a.say('Cleared 1.6 GB. The cache is 210 MB now, and the live indexes are untouched.');
}

// A subagent’s command that Claude Code refuses without asking (a deny rule here): the refusal card, then a
// retry once you allow it.
async function tidyWorkspace(a) {
  await a.thinkAloud('The scratch folder has three stale exports from last week. A subagent can list them and delete the old ones while I check the index.');
  a.status({ subagents: [{ name: 'tidier', state: 'tool', ctx: 9, doing: 'listing old exports' }] });
  await a.tool('Ran ls -la exports/', 400, { who: 'tidier' });
  await a.refused({
    label: 'Delete the old exports',
    tool: 'Bash',
    input: {
      command: 'rm exports/2026-10-14-full.jsonl exports/2026-10-14-delta.jsonl exports/2026-10-14-log.jsonl',
      description: 'Delete the old exports',
    },
    reason: 'Permission to use Bash with command rm exports/2026-10-14-full.jsonl exports/2026-10-14-delta.jsonl exports/2026-10-14-log.jsonl has been denied.',
    reasonType: 'rule',
    who: 'tidier',
  });
  a.status({ subagents: [] });
  await a.tool('index.status', 300);
  await a.say(
    'The index is healthy. My subagent couldn’t delete the three old exports: a permission rule refused `rm`. Allow it above and I’ll finish the tidy-up.',
  );
}

async function tidyRetry(a) {
  await a.thinkAloud('The person allowed the delete, so I can run it again now.', 500);
  await a.tool('Delete the old exports', 500);
  await a.say('Deleted the three old exports. The scratch folder is down to this week’s files.');
}

// The narrated walkthrough recipe: slides that follow a local voice, with the transcript always visible.
async function walkthrough(a) {
  await a.think(500);
  await a.say('Here’s ReAct as a short walkthrough. Press **Play** to hear it; the slides follow along, and the transcript is all there if you’d rather read.');
  a.t.show_app({
    id: 'react-walkthrough',
    title: 'Walkthrough: ReAct in four slides',
    code: walkthroughApp(),
    permissions: ['narrate.speak'],
    fallback: 'A four-slide walkthrough of ReAct with narration. Open Postbox to play it.',
  });
}

// A side question in a topic thread. The fork remembers the conversation up to the message it branched from.
async function topicReply(a) {
  await a.think(600);
  await a.say(
    'Because the observation is the only part of the loop that comes from outside the model. A thought can be wrong and still sound right; an observation checks it against what the tool actually returned. Without it, ReAct turns back into chain of thought, and the agent can talk itself into a plausible plan that fails.\n\nThis stays in the thread: the main conversation won’t see it unless you send it back.',
  );
}

async function topicSummary(a) {
  await a.think(500);
  await a.say(
    'In the thread we looked at why observations matter in ReAct: they’re the only outside evidence in the loop, so they keep the plan grounded. Nothing in the explainer changes. One idea for later: a practice step that hides an observation, to show how the plan drifts without it.',
  );
}

// A diagram drawn the way agents often first draw one: every step side by side, with long labels. Postbox’s
// diagram linter flags it as too small to read, and the redraw below is what a good fix looks like.
async function pipelineDiagram(a) {
  await a.think(500);
  await a.tool('read indexer/pipeline.md', 300);
  await a.say(
    'Here’s the whole indexing pipeline, from the raw files to both indexes:\n\n```mermaid\nflowchart LR\n  F[Gutenberg plain-text files] --> H[Strip license headers and footers]\n  H --> C[Detect chapter headings per book]\n  C --> P[Split chapters into passages of about 120 words]\n  P --> T[Tokenize, lowercase and drop stop words]\n  T --> B[Build the BM25 inverted index]\n  P --> E[Embed each passage for semantic search]\n  B --> M[Write manifest.json with counts]\n  E --> M\n```',
  );
}

async function redrawPipeline(a) {
  await a.think(400);
  await a.say(
    'That diagram was too wide to read here, so here it is top to bottom, in two parts.\n\n**Preparing the text**\n\n```mermaid\nflowchart TD\n  F[Plain-text files] --> H[Strip license text]\n  H --> C[Find chapters]\n  C --> P[Split into passages]\n```\n\n**Building the indexes**\n\n```mermaid\nflowchart TD\n  P[Passages] --> T[Tokenize]\n  T --> B[BM25 index]\n  P --> E[Embeddings]\n  B --> M[manifest.json]\n  E --> M\n```\n\nPassages are about 120 words, and tokenizing lowercases them and drops stop words.',
  );
}
