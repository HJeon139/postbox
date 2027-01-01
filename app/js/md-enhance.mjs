// Mermaid diagrams, each in its own sandboxed frame, KaTeX math, a review’s videos and stills, and links to what Work’s viewer opens (#1446) in
// rendered Markdown: agents' replies, a review's draft, the side panel. apps.mjs re-exports enhanceMarkdown.

import { MIN_TEXT_PX } from '/shared/diagram-lint.mjs';
import { afterPress } from './after-press.mjs';
import { api } from './client.mjs';
import { h } from './dom.mjs';
import { sayUndrawn } from './md-images.mjs';
import { guardPictures } from './md-slow.mjs';
import { holdStill } from './md-still.mjs';
import { keepPlayers, loadPlayers } from './md-video.mjs';
import { linkRoomRefs } from './room-links.mjs';
import { libSource, theme } from './sandbox-libs.mjs';

// Each drawn diagram's `message` listener, by its frame (#564). One whose frame has been in the page and has left it,
// with its reply drawn again or gone, is removed the next time a diagram is drawn or any message arrives. A frame
// drawn into a box that isn't in the page yet keeps its listener until it has been.
/** @type {Map<HTMLIFrameElement, { onMsg: (e: MessageEvent) => void, seen: boolean }>} */
const diagrams = new Map();

// The height each diagram’s source last drew at. A review draws its diagrams again each time it redraws (a comment
// box opened or closed, a view switched), and a new frame starts at the stylesheet’s 160 px until Mermaid measures it.
// Growing then moved what’s below it, the review’s Submit included, between a press and its release, and the press
// was lost (#1631). So a frame drawn again starts at its diagram’s height. An app’s frame in a review has the same
// risk: it starts at 200 px each time it’s drawn (#1632).
/** @type {Map<string, number>} */
const drawnHeight = new Map();

function dropGoneDiagrams() {
  for (const [iframe, d] of diagrams)
    if (iframe.isConnected) d.seen = true;
    else if (d.seen) {
      removeEventListener('message', d.onMsg);
      diagrams.delete(iframe);
    }
}

export function enhanceMarkdown(root) {
  dropGoneDiagrams();
  sayUndrawn(root);
  guardPictures(root, holdStill);
  loadPlayers(root);
  holdStill(root);
  for (const fig of root.querySelectorAll('figure.md-mermaid:not(.done)')) drawDiagram(fig);
  drawMath(root);
  linkRoomRefs(root);
}

/**
 * Moves what would start again if it were drawn again from old to next, the same item drawn again, both on the page: its
 * diagrams, and its videos and moving pictures (md-video.mjs, #2219). @param {Element} old @param {Element} next
 */
export function keepLive(old, next) {
  keepDiagrams(old, next);
  keepPlayers(old, next);
}

/**
 * Moves each diagram old has drawn to its place in next, the same item drawn again, both on the page: the same source
 * stays drawn, where a new frame would load Mermaid again and be blank until it had (#2243). A change of theme has each
 * one on the page drawn in it already (onThemeChange, apps.mjs). Only where the browser can move a frame without
 * reloading it (moveBefore); elsewhere it’s drawn again, as a new one is.
 * @param {Element} old @param {Element} next
 */
function keepDiagrams(old, next) {
  const drawn = [...old.querySelectorAll('figure.diagram')];
  if (!drawn.length || !('moveBefore' in Element.prototype)) return;
  for (const fig of next.querySelectorAll('figure.md-mermaid:not(.done)')) {
    const at = drawn.findIndex((box) => sourceOf.get(box) === fig.textContent);
    if (at < 0) continue;
    const [box] = drawn.splice(at, 1);
    /** @type {any} */ (fig.parentNode).moveBefore(box, fig);
    fig.remove();
  }
}
/** The source of what each diagram’s box shows. @type {WeakMap<Element, string>} */
const sourceOf = new WeakMap();

/** Puts a Mermaid figure's source in a sandboxed frame that draws it, with Show source. @param {Element} fig */
function drawDiagram(fig) {
  fig.classList.add('done');
  const src = fig.textContent;
  const pre = h('pre.mono', { hidden: true }, src);
  // Sandboxed by the policy the page is served with, like the apps. It loads only as it nears the view (#695): each
  // frame runs all of Mermaid, and Safari runs frames on the page’s own thread, so a long room’s diagrams loading at
  // once held every keystroke for 40 s. So a broken or too-small diagram is reported to its agent (#573, onError and
  // onSize) only once its frame loads, not as its reply is drawn (#731).
  const iframe = h('iframe', { title: 'Diagram', src: `/sandbox/mermaid?theme=${theme()}`, referrerpolicy: 'no-referrer', loading: 'lazy' });
  const known = drawnHeight.get(src);
  if (known) iframe.style.height = `${known}px`;
  const btn = h(
    'button.btn.sm.ghost',
    {
      type: 'button',
      'aria-expanded': 'false',
      onclick: () => {
        pre.hidden = !pre.hidden;
        btn.textContent = pre.hidden ? 'Show source' : 'Hide source';
        btn.setAttribute('aria-expanded', String(!pre.hidden));
      },
    },
    'Show source',
  );
  const box = h('figure.diagram', h('div.d-bar', h('span.label.grow', 'Diagram'), btn), iframe, pre);
  sourceOf.set(box, src);
  fig.replaceWith(box);
  listen(iframe, box, src);
}

/** The diagram messages already swept for: each listener hears the same event, and one sweep does for all of them. */
const swept = new WeakSet();

/**
 * Answers a diagram frame's messages. Only the diagram protocol's (`__pbd`) count: they sweep the listeners whose
 * frames have gone, once per message, and the frame's own then goes to its handler by type.
 */
function listen(iframe, box, src) {
  const d = { iframe, box, src };
  const onMsg = (e) => {
    if (e.data?.__pbd !== 1) return;
    if (!swept.has(e)) {
      swept.add(e);
      dropGoneDiagrams();
    }
    if (e.source !== iframe.contentWindow || e.origin !== 'null') return;
    if (e.data.type === 'ready') onReady(d);
    else if (e.data.type === 'error') onError(d, e.data);
    else if (e.data.type === 'size') onSize(d, e.data);
  };
  diagrams.set(iframe, { onMsg, seen: iframe.isConnected });
  addEventListener('message', onMsg);
}

/** The frame has loaded: it gets Mermaid and the source to draw. */
function onReady({ iframe, src }) {
  libSource('mermaid').then(({ js }) => iframe.contentWindow?.postMessage({ __pbd: 1, type: 'render', src, label: 'Diagram', lib: js }, '*'));
}

/**
 * Mermaid couldn't draw it: the server hears, once, so the agent gets Mermaid's message and can fix the diagram. The
 * person sees the frame's own “couldn't be drawn” text and Show source either way.
 */
function onError({ iframe, box, src }, data) {
  // Reported already: only a reply's diagram is, so there's nothing more to say.
  if (data.render && iframe.dataset.failed) return;
  if (data.render && report(box, { src, error: { message: String(data.message ?? ''), line: data.line ?? null } })) {
    iframe.dataset.failed = '1';
    return;
  }
  console.error(`Diagram: ${data.message}`);
}

/**
 * The frame measured its drawing: it takes that height, once no press is down on the page, since it moves what’s below
 * (after-press.mjs, #2727). A diagram too small to read is reported, once.
 */
function onSize({ iframe, box, src }, data) {
  const height = Math.min(data.height, 900);
  afterPress(iframe, () => {
    iframe.style.height = `${height}px`;
    drawnHeight.set(src, height);
    iframe.dataset.sized = '1';
  });
  if (typeof data.textPx === 'number') iframe.dataset.textPx = String(data.textPx);
  if (data.textPx < MIN_TEXT_PX && !iframe.dataset.reported && report(box, { src, textPx: data.textPx, width: data.width })) iframe.dataset.reported = '1';
}

/**
 * Tells the server about a diagram in a reply, for the agent that drew it. False when the diagram isn't in a reply (a
 * review's draft, the side panel), which has no agent to tell.
 * @param {Element} box @param {object} body
 */
function report(box, body) {
  const key = box.closest('[data-key]')?.getAttribute('data-key');
  const threadId = box.closest('[data-thread]')?.getAttribute('data-thread');
  if (!key || !threadId) return false;
  // Best effort: the person already sees the frame's own message, and the agent hears of a drawing problem only to
  // fix it, so a report that doesn't reach the server is dropped rather than shown.
  api(`/api/threads/${threadId}/items/${key}/diagram`, body).catch(() => {});
  return true;
}

/** Draws each formula in root not drawn yet with KaTeX, loaded the first time. @param {Element} root */
function drawMath(root) {
  const math = /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('.md-math:not(.rendered)'));
  if (math.length)
    loadKatex()
      .then((katex) => {
        for (const el of math) {
          // A reply is drawn more than once after it ends, and each draw asks for the same formulas while KaTeX loads:
          // one another ask has drawn is left as it is, since its text is now the drawing, not its source (“ttt” for $t$).
          if (el.classList.contains('rendered')) continue;
          const tex = /** @type {string} */ (el.textContent);
          try {
            katex.render(tex, el, { displayMode: el.dataset.display === 'true', throwOnError: false, trust: false, strict: 'ignore' });
            // KaTeX writes MathML beside the visual math, which is what screen readers read.
            el.classList.add('rendered');
            // A wide formula scrolls sideways in a narrow column; the keyboard has to be able to scroll it too.
            if (el.dataset.display === 'true')
              requestAnimationFrame(() => {
                if (el.scrollWidth > el.clientWidth + 1) el.tabIndex = 0;
              });
          } catch {
            /* leave the source visible */
          }
        }
      })
      // KaTeX didn't load: each formula stays as its source, which still reads.
      .catch(() => {});
}

/** @type {Promise<{ render: (tex: string, el: HTMLElement, options: object) => void }> | null} */
let katexP = null;
function loadKatex() {
  katexP ??= new Promise((resolve, reject) => {
    document.head.append(h('link', { rel: 'stylesheet', href: '/kit/vendor/katex/katex.min.css' }));
    const s = h('script', { src: '/kit/vendor/katex/katex.min.js' });
    s.onload = () =>
      resolve(/** @type {Window & { katex: { render: (tex: string, el: HTMLElement, options: object) => void } }} */ (/** @type {unknown} */ (window)).katex);
    s.onerror = reject;
    document.head.append(s);
  });
  return katexP;
}
