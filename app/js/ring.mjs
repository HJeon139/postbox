// <pb-ring>: an agent’s status ring. The center arc is the agent’s share of context in use; each subagent
// adds a thinner ring outside it with its own context and activity. Motion shows the state, and every
// motion eases in, eases out, then rests: generating turns the arc once; thinking runs a short bulge of
// thickness along it; calling tools sends a dot across the free part of the ring and back. Needs-you
// pulses amber. With reduced motion everything holds still (see workbench.css). What moves is drawn in an
// overlay of its own that turns and fades as one, so the page isn’t painted again each frame (#463).
//
//   <pb-ring name="indexer" state="tool" ctx="62" subs="gen:22:chunker:220000,tool:31:embedder:310000" size="sm">
//
// An agent on a host (#120) also says where it runs in its label: where="on host.example.com, connected, last heard
// from 2 min ago" (app/js/remote.mjs), in words, since the ring’s color says only what the agent is doing.
//
// A ring at rest, state="rest", says only whose it is: the ring beside an agent’s earlier reply, whose state and
// context show beside its latest one (#622). It draws its track alone, in the idle color.
//
// An agent out of quota (#442), state="quota", holds still in the idle color: it isn’t an alarm. Nor is one whose turn
// its provider failed and Postbox tries again on its own (#1713), state="retrying". Nor is one that has replied and waits
// only on its background work, a job or a subagent (#189), state="background-wait": its session’s state stays “tool”
// so delivery waits on it, and `background` says what it waits on. A ring is a button to what its agent needs only
// when the agent needs the person now (needs="you", from shared/needs.mjs).

import { quotaOut, retryingNow } from '/shared/agent-state.mjs';
import { formatTokens } from '/shared/codex-context.mjs';
import { needsAnother, needsMe } from './needs-mine.mjs';
import { ringWhere } from './remote.mjs';

// stopping: Stop was pressed, and its process hasn’t exited yet (#126). It holds still, in the idle color.
const STATE_WORD = {
  idle: 'Idle',
  think: 'Thinking',
  gen: 'Generating',
  tool: 'Calling tools',
  needs: 'Needs you',
  failed: 'Failed',
  stopping: 'Stopping',
  quota: 'Out of quota',
  retrying: 'Retrying',
  'background-wait': 'Waiting on background work',
};
const STATE_VAR = { idle: '--st-idle', think: '--st-think', gen: '--st-gen', tool: '--st-tool', needs: '--accent', failed: '--alert' };
const RING_SIZES = { xs: [4.5, 1.75, 3, 2], sm: [6, 2, 3.5, 2], lg: [10, 3, 5, 3], mark: [10.5, 2.5, 3, 2] }; // mark: with room for a harness’s mark inside (harness-mark.mjs)
const NS = 'http://www.w3.org/2000/svg';
export const stateWord = (s) => STATE_WORD[s] ?? 'Idle';

/** What “Needs you” reads when the need is another person’s (#1742): the agent waits, and not on the one looking. */
const THEIRS = 'Waits on another person';

/**
 * The state a session shows: its own, except that an agent whose turn only waits on its background work (#189) shows
 * that, not “Calling tools”. @param {any} se
 */
const shownState = (se) => (se.state === 'tool' && se.background === true ? 'background-wait' : se.state);

/**
 * A session’s state in a word or two, for the one looking: “Needs you” only when it is them it needs. Every other
 * state reads as it shows, whoever a need is for. @param {any} se
 */
export const stateWordOf = (se) => (se.state === 'needs' && needsAnother(se) ? THEIRS : stateWord(shownState(se)));

/**
 * One ring of a <pb-ring>: what holds still, drawn in the ring’s own SVG, and what moves, if anything, drawn in an SVG
 * of its own laid over it (#463). Only that overlay animates, by transform and opacity, one animation a ring: Safari
 * repainted a ring’s SVG every frame while any shape inside it animated, and a thinking ring had about 12 (one swell
 * per segment), so the compositor moves the overlay instead and the page isn’t painted again.
 * @returns {{ still: string, moving: { kind: 'turn'|'cross'|'sweep', style: string, inner: string } | null }}
 */
function ringSvg(c, r, sw, state, ctx) {
  const color = `var(${STATE_VAR[state] ?? '--st-idle'})`;
  const C = 2 * Math.PI * r;
  // With no measured context (#189) there’s no arc, since any length would read as an amount used; thinking and
  // generating show as the dot that crosses the ring, as calling tools does, so the activity still shows. The label
  // says the context is unknown.
  const L = ctx != null ? (C * ctx) / 100 : 0;
  const arc = (len, width = sw) =>
    `<g transform="rotate(-90 ${c} ${c})"><circle class="arc" cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-dasharray="${len} ${C - len}"/></g>`;
  const track = `<circle class="track" cx="${c}" cy="${c}" r="${r}" fill="none" stroke-width="${sw}"/>`;
  if (state === 'rest') return { still: track, moving: null };
  // Generating: the arc turns once, then rests.
  if (state === 'gen' && L > 0) return { still: track, moving: { kind: 'turn', style: '', inner: arc(L) } };
  // Thinking: a short bulge of the arc’s thickness travels along it, fading in at its start and out at its end. It
  // spans about three of the segments the arc was once cut into, each of which swelled in turn (#1565), and never less
  // than two and a half arc widths, so a short arc still shows a round bulge rather than a spike.
  if (state === 'think' && L > 0) {
    const len = Math.min(L, Math.max(2.5 * sw, (3 * L) / Math.max(6, Math.round(L / (sw * 1.1)))));
    const sweep = ((L - len) / C) * 360;
    return { still: track + arc(L), moving: { kind: 'sweep', style: `--a2:${sweep}deg`, inner: swell(c, r, sw, len, color) } };
  }
  const moving = state === 'tool' || (ctx == null && (state === 'think' || state === 'gen'));
  if (!moving) return { still: track + arc(L), moving: null };
  // Calling tools: a dot crosses the free part of the ring and back.
  const margin = ((sw * 1.6) / r) * (180 / Math.PI);
  const ctxNum = ctx ?? 0;
  const a1 = 3.6 * ctxNum + margin,
    a2 = 360 - margin;
  const rest = a1 < a2 ? a1 : 3.6 * ctxNum + (360 - 3.6 * ctxNum) / 2;
  const dot = (style) => `<circle class="dot" cx="${c}" cy="${c - r}" r="${Math.max(1.3, sw * 0.8)}" fill="${color}"${style ? ` style="${style}"` : ''}/>`;
  // No room to cross: the dot holds still where it rests.
  if (a1 >= a2) return { still: track + arc(L) + dot(`transform:rotate(${rest}deg)`), moving: null };
  return { still: track + arc(L), moving: { kind: 'cross', style: `--a1:${a1}deg;--a2:${a2}deg;transform:rotate(${rest}deg)`, inner: dot('') } };
}

/**
 * The thinking bulge, from the top of the ring clockwise along len of it: discs centered on the arc, close enough to
 * read as one shape, whose radius rises from half the arc’s width at both ends to the arc’s full width in the middle,
 * on a raised cosine, as the arc’s segments once swelled one after another. Discs keep both ends as round as the arc’s
 * own caps, and a short bulge is a round blob, as a single swollen segment was. It’s drawn once and only turned and
 * faded (#463), so its shape costs no paint: measured against the block it replaced, it took the same paints (none),
 * main-thread time and CPU in Chromium and WebKit (#1565).
 */
function swell(c, r, sw, len, color) {
  // A quarter of the arc’s width apart, the discs’ outline dips by under 2% of that width between them.
  const count = Math.min(32, Math.ceil(len / (sw / 4)) + 1);
  let discs = '';
  for (let i = 0; i < count; i++) {
    const u = count === 1 ? 0.5 : i / (count - 1);
    const a = (u * len) / r;
    const radius = (sw / 2) * (1 + Math.sin(Math.PI * u) ** 2);
    discs += `<circle cx="${(c + r * Math.sin(a)).toFixed(2)}" cy="${(c - r * Math.cos(a)).toFixed(2)}" r="${radius.toFixed(2)}"/>`;
  }
  return `<g class="swell" fill="${color}">${discs}</g>`;
}

/** An SVG of a ring’s size, S by S, holding what ringSvg() drew. */
function ringBox(S, html) {
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('width', S);
  el.setAttribute('height', S);
  el.setAttribute('viewBox', `0 0 ${S} ${S}`);
  el.innerHTML = html; // lint-allow dom: ringSvg() builds it from numbers and Postbox’s fixed state names.
  return el;
}

/** What moves in one ring, laid over it and hidden from assistive tech: the ring’s label says the state. */
function moverBox(S, m) {
  const el = ringBox(S, m.inner);
  el.setAttribute('class', `mover ${m.kind}`);
  el.setAttribute('aria-hidden', 'true');
  if (m.style) el.setAttribute('style', m.style);
  return el;
}

const parseSubs = (spec) =>
  (spec || '')
    .split(',')
    .filter(Boolean)
    .map((p) => {
      const [state, ctx, name, tokens] = p.split(':');
      // An empty ctx is unknown (#189): the subagent sent no usage, so it isn’t shown as 0%.
      return {
        state,
        ctx: ctx === '' || ctx === undefined || Number.isNaN(+ctx) ? null : Math.max(0, Math.min(100, +ctx)),
        name: name || 'subagent',
        tokens: Number(tokens) || 0,
      };
    });

/**
 * What a ring says of its context: a subagent’s tokens, since no harness says the window of every subagent’s model, and an
 * agent’s share of its window. @param {number|null} ctx @param {number} tokens
 */
function contextWords(ctx, tokens) {
  if (tokens) return `${formatTokens(tokens)} tokens of context`;
  return ctx == null ? 'context unknown' : `${ctx}% of context used`;
}

/**
 * Builds the subs attribute from a session’s subagents. A stored session can hold null there, which is none: its ring
 * is on every surface, and reading it as a list stopped the page from loading (#2094).
 * @param {any[] | null} [subagents]
 */
export const subsAttr = (subagents) =>
  (subagents ?? [])
    .map((s) => `${s.state}:${Number.isFinite(s.ctx) ? Math.round(s.ctx) : ''}:${String(s.name).replace(/[,:]/g, ' ')}:${s.tokens ?? ''}`)
    .join(',');

class PbRing extends HTMLElement {
  holding = false;
  static observedAttributes = ['state', 'ctx', 'tokens', 'subs', 'size', 'name', 'where', 'needs', 'theirs', 'period'];
  connectedCallback() {
    this.render();
  }
  attributeChangedCallback(_, a, b) {
    if (this.isConnected && a !== b && !this.holding) this.render();
  }
  render() {
    const state = this.getAttribute('state') || 'idle';
    const rawCtx = this.getAttribute('ctx');
    const hasCtx = rawCtx !== null && rawCtx !== '' && rawCtx !== 'unknown' && !Number.isNaN(+rawCtx);
    const ctx = hasCtx ? Math.max(0, Math.min(100, +rawCtx)) : null;
    const subs = parseSubs(this.getAttribute('subs'));
    const size = this.getAttribute('size') || 'sm';
    const name = this.getAttribute('name') || 'Agent';
    const [rb, sw, pitch, cap] = RING_SIZES[size] ?? RING_SIZES.sm;
    const shown = subs.slice(0, cap);
    const R = rb + shown.length * pitch;
    const S = Math.ceil(2 * (R + sw / 2 + 1));
    const c = S / 2;
    const rings = [ringSvg(c, rb, sw, state, ctx), ...shown.map((s, i) => ringSvg(c, rb + (i + 1) * pitch, sw * 0.8, s.state, s.ctx))];
    let inner = rings.map((x) => x.still).join('');
    // An agent that waits on another person shows its state, and doesn’t pulse for this one (#1742).
    if (state === 'needs' && !this.getAttribute('theirs')) inner += `<circle class="pulse" cx="${c}" cy="${c}" r="${R + sw}" fill="none" stroke-width="1.4"/>`;
    const svg = ringBox(S, inner);
    svg.setAttribute('role', 'img');
    const movers = rings.map((x) => x.moving && moverBox(S, x.moving)).filter((m) => m !== null);
    const subText = subs.length
      ? `; ${subs.length} subagent${subs.length === 1 ? '' : 's'}: ` +
        subs.map((x) => `${x.name} ${stateWord(x.state).toLowerCase()}, ${contextWords(x.ctx, x.tokens)}`).join('; ')
      : '';
    const where = this.getAttribute('where') || '';
    const ctxText = contextWords(ctx, Number(this.getAttribute('tokens')));
    const label =
      state === 'rest'
        ? name
        : `${name}: ${state === 'needs' && this.getAttribute('theirs') ? THEIRS : stateWord(state)}, ${ctxText}${where ? `; ${where}` : ''}${subText}`;
    // period="": its control says more after it; a period the control put after an image’s name would stand apart.
    const said = this.hasAttribute('period') ? `${label}.` : label;
    svg.setAttribute('aria-label', said);
    const title = document.createElementNS(NS, 'title');
    title.textContent = said;
    svg.prepend(title);
    const parts = [svg, ...movers];
    if (subs.length > cap) {
      const more = document.createElement('span');
      more.className = 'ring-more';
      more.textContent = `+${subs.length - cap}`;
      more.setAttribute('aria-hidden', 'true');
      parts.push(more);
    }
    this.replaceChildren(...parts);
    // While its agent needs you, a ring outside any link or button is a button of its own, to what it needs (#285,
    // needs-nav.mjs). In a link or a button, that control goes there instead.
    if (this.dataset.session && state !== 'rest' && this.getAttribute('needs') === 'you' && !this.parentElement?.closest('a, button')) {
      this.setAttribute('role', 'button');
      this.setAttribute('tabindex', '0');
      this.setAttribute('aria-label', `${label}. Go to what ${name} needs`);
    } else if (this.getAttribute('role') === 'button') {
      for (const a of ['role', 'tabindex', 'aria-label']) this.removeAttribute(a);
    }
  }
}
if (!customElements.get('pb-ring')) customElements.define('pb-ring', PbRing);

/**
 * The state a session’s ring shows: out of quota, or retrying on its own, a failed or idle agent’s ring says so, and
 * isn’t the alert color of a failure the person can act on. Waiting on its background work, it holds still.
 */
function ringState(se) {
  const resting = !se.state || se.state === 'idle' || se.state === 'failed';
  if (resting && quotaOut(se)) return 'quota';
  if (retryingNow(se)) return 'retrying';
  return shownState(se) ?? 'idle';
}

/**
 * A ring element for a session, or updates an existing one in place (keeps its animation running). It draws once for
 * all the attributes that changed, not once for each: a session change moves state and context together (#622).
 * @param {any} se @param {string} [size] @param {Element | null} [existing]
 */
export function ringFor(se, size = 'sm', existing = null) {
  const el = /** @type {PbRing} */ (existing ?? document.createElement('pb-ring'));
  let changed = false;
  const set = (k, v) => {
    if (el.getAttribute(k) === v) return;
    el.setAttribute(k, v); // lint-allow dom: k is one of the literal names below.
    changed = true;
  };
  el.holding = true;
  set('name', se.handle);
  set('state', ringState(se));
  set('needs', needsMe(se) ? 'you' : '');
  set('theirs', needsAnother(se) ? 'yes' : '');
  set('ctx', se.ctx != null ? String(se.ctx) : 'unknown');
  set('subs', subsAttr(se.subagents));
  set('size', size);
  set('where', ringWhere(se));
  el.holding = false;
  if (changed && el.isConnected) el.render();
  return el;
}

/** Rests a ring (#622): it says only whose it is. ringFor() wakes it. */
export function restRing(el) {
  el.holding = true;
  el.setAttribute('state', 'rest');
  // Nor is it a button to what its agent needs: it doesn’t follow the session, so it would outlive the need.
  for (const a of ['ctx', 'subs', 'where', 'needs', 'theirs']) el.removeAttribute(a);
  el.holding = false;
  if (el.isConnected) el.render();
  return el;
}
