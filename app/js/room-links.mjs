// Links in an agent’s reply to what Work’s viewer opens (#1446): inline code that names one of the room’s assets or
// one of the conversation’s changed files, and any asset id in the text. Each becomes a link to the pane’s own address
// (`?work&at=<id>`), so it opens beside the conversation, and a reload or a new tab opens it again. The text stays the
// same text node, moved into an <a> made with h(). It runs with the diagrams and math (md-enhance.mjs), when a reply is
// drawn; one drawn again is linked again, and one already linked is left as it is.

import { ASSET_ID, conversationOf, hasRefs, refLookup } from '/shared/room-refs.mjs';
import { client } from './client.mjs';
import { h } from './dom.mjs';
import { openWork, paneHref } from './ui.mjs';

/**
 * The lookup for a conversation, kept while the state is the same: a room’s replies are drawn together, and a long
 * room mounts them as you scroll. `any` says whether the conversation has anything to link: with no live asset and no
 * changed file, a reply costs no DOM query at all (#1447 review: the pass slowed a scroll back in a room with none).
 */
/** @type {{ state: typeof client.state, key: string, any: boolean, find: (t: string) => import('/shared/room-refs.mjs').Ref | null }} */
let cached = { state: null, key: '', any: false, find: (/** @type {string} */ _t) => /** @type {import('/shared/room-refs.mjs').Ref | null} */ (null) };
function lookupFor(convId) {
  const key = `${convId}\u0000${client.seq}`;
  if (cached.key !== key || cached.state !== client.state)
    cached = { state: client.state, key, any: hasRefs(client.state, convId), find: refLookup(client.state, convId) };
  return cached;
}

/** The link around a node: to the pane, opened in place unless a modifier asks for a new tab. */
function link(convId, at, node) {
  return h(
    'a.room-ref',
    {
      href: paneHref(convId, { work: true, at }),
      onclick: (/** @type {MouseEvent} */ e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        openWork(convId, { at });
      },
    },
    node,
  );
}

/**
 * Text nodes under root that hold an asset id’s prefix and aren’t in code, a link, a code block or a glossary term
 * (which takes focus itself, so a link in it would nest). Walked only when the reply’s text has the prefix at all, and a
 * node is checked for where it sits only once its text has it.
 * @param {Element} root
 */
function plainText(root) {
  const out = [];
  if (!root.textContent?.includes('as_')) return out;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent?.includes('as_') && !n.parentElement?.closest('a, code, pre, .term')) out.push(n);
  return out;
}

/** Splits a text node at each asset id the room has, each id into a link. */
function linkIds(convId, find, node) {
  const text = node.textContent ?? '';
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(ASSET_ID)) {
    if (!find(m[0])) continue;
    parts.push(text.slice(last, m.index), link(convId, m[0], m[0]));
    last = m.index + m[0].length;
  }
  if (!parts.length) return;
  node.replaceWith(...parts, text.slice(last));
}

/**
 * Links what a reply names, in a box inside a conversation’s transcript or thread ([data-thread]).
 * @param {Element} root
 */
export function linkRoomRefs(root) {
  const threadId = root.closest('[data-thread]')?.getAttribute('data-thread');
  const threads = client.state?.threads;
  if (!threadId || !threads?.[threadId]) return;
  const convId = conversationOf(threads, threadId);
  const { any, find } = lookupFor(convId);
  if (!any && !client.workRooms.has(convId)) return;
  const codes = [...root.querySelectorAll('code')].filter((c) => !c.closest('a, pre, .term'));
  const files = [];
  for (const code of codes) {
    const ref = find(code.textContent ?? '');
    if (ref) linkCode(convId, ref.at, code);
    else if (client.workRooms.has(convId) && code.textContent?.trim()) files.push(code);
  }
  if (files.length) queueFileLinks(convId, files);
  if (any) for (const n of plainText(root)) linkIds(convId, find, n);
}

function linkCode(convId, at, code) {
  const a = link(convId, at, null);
  code.replaceWith(a);
  a.append(code);
}

const waiting = new Map();
const resolved = new WeakMap();
const MAX_LOOKUPS = 500;
const MAX_QUERY = 6000;
const MAX_NAMES = 100;

function rememberedNames(state, convId) {
  let rooms = resolved.get(state);
  if (!rooms) resolved.set(state, (rooms = new Map()));
  const seq = client.workFileSeq.get(convId);
  let cache = rooms.get(convId);
  if (!cache || cache.seq !== seq) rooms.set(convId, (cache = { seq, names: new Map() }));
  return cache.names;
}

function* nameBatches(names) {
  let batch = [];
  let length = 0;
  for (const name of names) {
    const encoded = new URLSearchParams({ ref: name }).toString().length + 1;
    if (encoded > MAX_QUERY) continue;
    if (batch.length === MAX_NAMES || length + encoded > MAX_QUERY) {
      yield batch;
      batch = [];
      length = 0;
    }
    batch.push(name);
    length += encoded;
  }
  if (batch.length) yield batch;
}

function linkFileNodes(convId, at, name, nodes) {
  if (!at) return;
  for (const node of nodes) {
    if (node.isConnected && !node.closest('a') && node.textContent.trim() === name) linkCode(convId, at, node);
  }
}

function queueFileLinks(convId, nodes) {
  if (!waiting.has(convId)) {
    waiting.set(convId, []);
    queueMicrotask(() => void loadFileLinks(convId));
  }
  waiting.get(convId).push(...nodes);
}

async function loadFileLinks(convId) {
  const nodes = waiting.get(convId);
  waiting.delete(convId);
  const { state, epoch } = client;
  const codes = new Map();
  const known = rememberedNames(state, convId);
  for (const node of nodes) {
    const name = node.textContent.trim();
    if (name.length > 1000) continue;
    if (known.has(name)) {
      linkFileNodes(convId, known.get(name), name, [node]);
      continue;
    }
    if (!codes.has(name)) codes.set(name, []);
    codes.get(name).push(node);
  }
  try {
    for (const batch of nameBatches(codes.keys())) {
      const q = new URLSearchParams(batch.map((name) => ['ref', name]));
      const r = await fetch(`/api/threads/${encodeURIComponent(convId)}/work?${q}`, { cache: 'no-store' });
      if (!r.ok) return;
      const { refs, epoch: from } = await r.json();
      if (client.state !== state || client.epoch !== epoch || from !== epoch || rememberedNames(state, convId) !== known) return;
      for (const [i, name] of batch.entries()) {
        const at = refs[i];
        known.set(name, at ?? null);
        if (known.size > MAX_LOOKUPS) known.delete(known.keys().next().value);
        linkFileNodes(convId, at, name, codes.get(name));
      }
    }
  } catch {
    // A reference that couldn’t be read stays as the code the agent wrote.
  }
}
