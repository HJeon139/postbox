// The panel beside a conversation for a topic or side thread: its head (Summarize back, Copy link, Close), who is in
// it, the message a topic started from, and the thread’s own transcript and composer.

import { renderMarkdown } from '/shared/markdown.mjs';
import { handles } from './agent-markdown.mjs';
import { inThreadLine } from './agents.mjs';
import { enhanceMarkdown } from './apps.mjs';
import { api, client, itemIn, S, sessionsOf, threadLink } from './client.mjs';
import { h, icon, trusted } from './dom.mjs';
import { fetchRange } from './item-ranges.mjs';
import { openAtReview } from './side-open.mjs';
import { mountComposer, mountTranscript } from './thread.mjs';
import { navigate, openMenu, say, toast } from './ui.mjs';

/**
 * The panel beside a conversation. It holds a topic thread (yours, from a message), or a side thread between agents
 * from before #372, which reads only: agents talk in the conversation now. Each has Summarize back.
 */
export function mountSidePanel(parentId, sideId) {
  const side = S().threads[sideId];
  if (!side) return null;
  const topic = side.kind === 'topic';
  const parent = S().threads[parentId];
  const tr = mountTranscript(sideId, { inPanel: true });
  // A side thread from before #372 has no composer: writing there would restart what #372 ended.
  const comp = topic ? mountComposer(sideId, { side: true }) : null;
  // The composer is the scroll box’s last child, floating over the end of the thread as the conversation’s does (#1500).
  const foot = h(
    'div.sp-foot',
    comp?.el ?? h('p.small.dim', { role: 'note' }, 'This side thread is read-only. Agents talk in the conversation now, where you can reply.'),
  );
  const body = h('div.sp-body', tr.el, foot);
  if (topic) void rootOf(parentId, side.rootItemId).then((root) => body.prepend(threadRoot(root) ?? ''));
  // Who is in a topic thread, in a line: the conversation’s agents, from their one session there (#228).
  const who = topic ? inThreadLine(sideId) : null;
  const summarize = summarizeButton(sideId, parent);
  // Each line is cut to one with an ellipsis, so its whole text is its title too (#551).
  const name = topic ? 'Thread' : side.title;
  const from = topic ? `in ${parent?.title ?? 'the conversation'}` : `Side thread from ${parent?.title ?? 'this conversation'}`;
  const el = h(
    'aside.sidepanel',
    { 'aria-labelledby': 'sp-title' },
    h(
      'div.sp-head',
      icon('thread', 'dim'),
      h('div.grow', h('b.sp-line', { id: 'sp-title', title: topic ? null : name }, name), h('div.small.dim.sp-line', { title: from }, from)),
      summarize.el,
      copyLink(sideId, topic),
      h(
        'button.btn.icon.sm.ghost',
        { type: 'button', 'aria-label': topic ? 'Close thread' : 'Close side thread', onclick: () => navigate(`#/t/${parentId}`) },
        icon('x'),
      ),
    ),
    who ? h('div.sp-agents', who.el) : null,
    body,
  );
  // A file dropped anywhere on the panel attaches to the panel’s composer, not the conversation’s.
  comp?.dropZone(el);
  requestAnimationFrame(() => {
    tr.settle();
    if (topic) openAtReview(tr.el);
  });
  return {
    el,
    destroy() {
      summarize.destroy();
      who?.destroy();
      tr.destroy();
      comp?.destroy();
    },
  };
}

/** Summarize back’s label while it waits, which its button keeps room for at rest (#551). */
const REQUESTED = 'Summary requested…';

/**
 * Summarize back (#93, #225): asks an agent of the thread for a short summary, posted in the conversation. In a side
 * thread a menu picks which of its two agents writes it, the one that started it first. One summary at a time: from the
 * request until it’s posted or the turn ends, the button waits. The server keeps the request on the thread, so a reload
 * or a second tab waits too, and it refuses a second one. From the click until the server’s own state shows the
 * request: its agent at work on it.
 */
function summarizeButton(sideId, parent) {
  let asking = false;
  const pending = () => {
    const ask = S().threads[sideId]?.summaryPending;
    const se = ask && S().sessions[ask.sessionId];
    const working = !!(se && !se.retiredFork && ['think', 'gen', 'tool', 'needs'].includes(se.state));
    if (working) asking = false;
    return asking || working;
  };
  const ask = (handle) => {
    asking = true;
    paint();
    api(`/api/threads/${sideId}/summarize`, handle ? { handle } : {})
      .then(() => toast({ title: 'Summary requested', text: `It will appear in ${parent?.title ?? 'the conversation'} when it’s written.` }))
      .catch((e) => {
        asking = false;
        toast({ title: 'Couldn’t ask for a summary', text: e.message, level: 'blocking' });
      })
      .finally(paint);
  };
  const t = S().threads[sideId];
  const two = t?.kind === 'side' ? String(t.pair ?? '').split('|') : null;
  const pair = two && [...two.filter((x) => x !== t.woke), ...two.filter((x) => x === t.woke)];
  const el = h(
    'button.btn.sm',
    {
      type: 'button',
      title: `Ask ${pair ? 'one of its agents' : 'the thread’s agent'} for a short summary, and post it in the conversation`,
      ...(pair ? { 'aria-haspopup': 'menu', 'aria-expanded': 'false' } : {}),
      // Its width is its widest label’s, so “Summary requested…” moves nothing beside it (#551).
      'data-widest': REQUESTED,
      onclick: () => (pair ? chooseWriter(el, t, pair, ask) : ask(null)),
    },
    'Summarize back',
  );
  const paint = () => {
    const waiting = pending();
    // Disabled, it can’t keep focus: the thread’s composer takes it, or in a side thread from before #372, which has
    // none, the panel’s Close button, so focus stays in the panel.
    if (waiting && document.activeElement === el)
      (document.getElementById('side-input') ?? el.closest('.sidepanel')?.querySelector('.sp-head button[aria-label^="Close"]'))?.focus();
    el.disabled = waiting || !(S().threads[sideId]?.lastSpeaker || S().threads[sideId]?.woke);
    const label = waiting ? REQUESTED : 'Summarize back';
    if (el.textContent !== label) el.textContent = label;
  };
  paint();
  const mine = (ch) =>
    (ch.type === 'thread' && ch.data.id === sideId) || (ch.type === 'session' && ch.data.id === S().threads[sideId]?.summaryPending?.sessionId);
  return { el, destroy: client.on((ch) => (mine(ch) || ch.type === 'load') && paint()) };
}

/**
 * Summarize back’s menu in a side thread: which of its pair writes the summary, from those still in the conversation.
 * The server refuses one deleted since, rather than bring it back (#283). With neither left, no empty menu: the
 * server’s refusal says who’s gone and what to do.
 */
function chooseWriter(el, t, pair, ask) {
  const here = new Set(sessionsOf(t.parentId).flatMap((x) => (x.retiredFork ? [] : [x.handle])));
  const left = pair.filter((x) => here.has(x));
  if (!left.length) return ask(null);
  // A side thread from before Postbox kept whom it woke can’t say who started it.
  const options = left.map((x) => ({ label: `${x} writes it`, desc: t.woke && x !== t.woke ? 'started this thread' : '', run: () => ask(x) }));
  openMenu(el, options, { label: 'Who writes the summary' });
}

/**
 * Copy link (#121): the thread’s address, to paste in a message. An agent that gets it can read the thread with
 * read_conversation, and the composer’s # inserts the same link.
 */
function copyLink(threadId, topic) {
  const b = h(
    'button.btn.sm',
    {
      type: 'button',
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(threadLink(threadId));
          say('Link copied. Paste it in a message, and the agent can read this thread.');
          b.textContent = 'Copied';
        } catch {
          toast({ title: 'Couldn’t copy the link', text: threadLink(threadId) });
        }
        setTimeout(() => {
          b.textContent = 'Copy link';
        }, 2000);
      },
      'aria-label': topic ? 'Copy link to this topic thread' : 'Copy link to this side thread',
      'data-widest': 'Copy link',
    },
    'Copy link',
  );
  return b;
}

/** The message a topic thread branched from, at its top. */
/**
 * The message a topic thread branched from: from the conversation’s loaded items, else that one item from the server
 * (#1155); null if it’s gone. @param {string} parentId @param {string} id
 */
async function rootOf(parentId, id) {
  const held = itemIn(parentId, id);
  if (held) return held;
  const answer = await fetchRange(parentId, `?around=${encodeURIComponent(id)}&limit=1`).catch(() => null);
  return answer?.items.find((it) => it.id === id) ?? null;
}

function threadRoot(root) {
  if (!root) return null;
  const text = root.kind === 'block' ? `${root.block?.title ?? root.block?.type ?? 'A block'}${root.block?.type === 'app' ? ' (app)' : ''}` : (root.text ?? '');
  // A long message is clamped to a few lines here; it’s all in the conversation beside it.
  const md = h('div.md.clamped', { html: trusted(renderMarkdown(text, { mentions: handles() })) });
  queueMicrotask(() => enhanceMarkdown(md));
  const more = h(
    'button.btn.sm.ghost',
    {
      type: 'button',
      'aria-expanded': 'false',
      onclick: (e) => {
        const open = md.classList.toggle('clamped') === false;
        e.currentTarget.setAttribute('aria-expanded', String(open));
        e.currentTarget.textContent = open ? 'Show less' : 'Show all';
      },
    },
    'Show all',
  );
  return h('div.thread-root', h('span.label', root.kind === 'user' ? 'You' : (root.handle ?? '')), md, text.length > 280 || /\n\s*\n/.test(text) ? more : null);
}
