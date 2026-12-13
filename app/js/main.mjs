// Boot, routing, color mode, notifications and hover-card content. Keyboard shortcuts are in keys.mjs.

import './ring.mjs';
import { onThemeChange } from './apps.mjs';
import { CAPTURE, mountCapture } from './capture-view.mjs';
import { client, connect, hrefOf, load, needsYou } from './client.mjs';
import { $, h, icon } from './dom.mjs';
import './focus-clear.mjs';
import { hoverContent } from './hover-content.mjs';
import './keys.mjs';
import './live-frames.mjs';
import { startLagLog } from './lag-log.mjs';
import { goHome, lastIn, latestIn, remember } from './last-place.mjs';
import { focusAddressed } from './needs-nav.mjs';
import { notify } from './notify-toast.mjs';
import { closeThread, loaded, whenLoaded } from './open-threads.mjs';
import { loadsInstead } from './page-version.mjs';
import './narrow-confirm.mjs';
import { mountPane } from './pane.mjs';
import { canonical } from './pane-route.mjs';
import './quota-reset.mjs';
import { theme } from './sandbox-libs.mjs';
import { mountEmptyProject, mountRail, mountThreads, railHidden, topbar } from './shell.mjs';
import { mountComposer, mountTranscript } from './thread.mjs';
import { refreshTop, topbarChanged } from './topbar-refresh.mjs';
import { initHoverCards, navigate, route, say, setAttention } from './ui.mjs';
import { shownOr } from './view-boundary.mjs';

const root = $('#root');
let mounted = [];
let current = null;
/** The open conversation’s right pane, which changes in place while you stay in the conversation. */
let pane = null;
/** The open conversation’s column beside the rail and any pane, kept so the view report reads its width without a scan. */
let conversation = null;
/** @param {{ rebuild?: boolean }} [opts]  rebuild: the whole view, even when only the pane changed */
/**
 * A conversation whose items the page hasn't loaded: what shows stays until they're here, then the route renders
 * again and it opens with them, drawn once (open-threads.mjs, whenLoaded). One whose load failed opens once it's
 * over, and its view loads it again. Says whether render waits.
 * @param {any} r @param {boolean} rebuild @param {string | undefined} waited  the conversation render already waited for
 */
function heldForItems(r, rebuild, waited) {
  if (r.view !== 'thread' || r.threadId === waited || !client.state.threads[r.threadId] || loaded(r.threadId)) return false;
  const id = r.threadId;
  void whenLoaded(id).then(() => {
    if (route().threadId === id) shownOr(root, () => render({ rebuild, waited: id }));
    closeThread(id);
  });
  return true;
}

/** @param {{ rebuild?: boolean, waited?: string }} [o] */
function render({ rebuild = false, waited = undefined } = {}) {
  const r = route();
  const to = canonical(r, current);
  if (to) {
    navigate(to, { replace: true });
    return;
  }
  // Within a conversation, opening and closing a thread or Work changes only the pane: the transcript, the composer
  // and where you were in them stay as they are.
  if (!rebuild && pane && current?.view === 'thread' && r.view === 'thread' && r.threadId === current.threadId) {
    current = r;
    pane.set(r);
    document.getElementById('work-button')?.setAttribute('aria-pressed', String(r.slot === 'work'));
    view(r.threadId);
    return;
  }
  if (heldForItems(r, rebuild, waited)) return;
  for (const m of mounted) m.destroy?.();
  mounted = [];
  pane = null;
  // Set again only by a room’s view: kept while the project or Threads page shows, it held the room you left (#945).
  conversation = null;
  if (r.view === 'thread' && !client.state.threads[r.threadId]) {
    navigate('#/');
    return;
  }
  current = r;
  if (r.view === 'project' || r.view === 'threads') {
    const project = client.state.projects[r.projectId];
    if (!project) {
      navigate('#/');
      return;
    }
    // A project opens on the conversation you were last in there, else its latest.
    if (r.view === 'project') {
      const target = lastIn(project.id) ?? latestIn(project.id);
      if (target) {
        // Replace, not push: Back from the conversation should skip the project link that led here.
        navigate(`#/t/${target}`, { replace: true });
        return;
      }
    }
    const rail = mountRail(null, { projectId: project.id, view: r.view });
    const page = r.view === 'threads' ? mountThreads(project.id) : mountEmptyProject(project.id);
    mounted.push(rail, page);
    root.replaceChildren(
      h(
        'div.app',
        { class: railHidden() ? 'rail-hidden' : '' },
        topbar({ title: r.view === 'threads' ? 'Threads' : '', projectId: project.id }),
        rail.el,
        h('div.main', rail.strip, page.el),
      ),
    );
    setAttention(needsYou().length, `${r.view === 'threads' ? 'Threads · ' : ''}${project.name}`);
    return;
  }
  // There’s no overview or Archived page (#320): Postbox opens the conversation you were last in, else a project’s.
  if (r.view === 'overview') return goHome(root);
  const t = client.state.threads[r.threadId];
  // Side threads and topic threads open in the panel beside their conversation.
  if (t.kind === 'side' || t.kind === 'topic') {
    navigate(hrefOf(t.id));
    return;
  }
  remember(t);
  const rail = mountRail(t.id);
  const tr = mountTranscript(t.id);
  const comp = mountComposer(t.id);
  const jumpBox = h('div.jump', { hidden: true });
  tr.setJump((n) => {
    jumpBox.hidden = !n;
    jumpBox.replaceChildren(h('button.btn.sm', { type: 'button', onclick: () => tr.scrollToEnd(true) }, icon('down', 'i-sm'), `Jump to latest · ${n} new`));
  });
  comp.el.querySelector('.col').style.position = 'relative';
  comp.el.querySelector('.col').prepend(jumpBox);
  // The right pane: a thread, Work, or both.
  pane = mountPane(t.id);
  mounted.push(rail, tr, comp, pane);
  conversation = h('div.main', rail.strip, tr.el, comp.el);
  const shell = h('div.app', { class: railHidden() ? 'rail-hidden' : '' }, topbar({ title: t.title, threadId: t.id }), rail.el, conversation, pane.el);
  root.replaceChildren(shell);
  pane.set(r);
  requestAnimationFrame(() => tr.settle());
  view(t.id);
  setAttention(needsYou().length, t.title);
}

// Tell the server which thread is open, so finished replies there don’t count as unread.
let viewTimer = 0;
function view(threadId) {
  clearInterval(viewTimer);
  const ping = () => {
    if (document.visibilityState !== 'visible' || route().threadId !== threadId) return;
    // With the window’s size and theme, and how wide the conversation is beside the rail and any pane, which view_app
    // renders apps at (#95).
    const column = conversation?.isConnected ? conversation.clientWidth : undefined;
    const at = JSON.stringify({ width: innerWidth, height: innerHeight, column, theme: theme() });
    fetch(`/api/threads/${threadId}/view`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: at }).catch(() => {});
    // A thread open in the panel is being read too.
    const side = route().sideId;
    if (side) fetch(`/api/threads/${side}/view`, { method: 'POST' }).catch(() => {});
  };
  ping();
  viewTimer = setInterval(ping, 10000);
}
document.addEventListener('visibilitychange', () => {
  if (current?.threadId) view(current.threadId);
});

// ── Color mode ──────────────────────────────────────────────────────────────────────────

const media = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const pref = client.state?.settings?.theme ?? 'system';
  try {
    localStorage.setItem('pb-theme', pref);
  } catch {}
  const mode = pref === 'system' ? (media.matches ? 'light' : 'dark') : pref;
  if (document.documentElement.dataset.theme !== mode) {
    document.documentElement.dataset.theme = mode;
    onThemeChange();
  }
}
media.addEventListener('change', applyTheme);

// ── Live updates that change the shell ──────────────────────────────────────────────────

client.on((ch) => {
  if (ch.type === 'settings' || ch.type === 'load') applyTheme();
  if (ch.type === 'notify') notify(ch.data);
  if (['thread', 'remove', 'project'].includes(ch.type) || (ch.type === 'session' && topbarChanged(ch.data))) refreshTop({ root, current, render });
  if (ch.type === 'remove' && ch.data.kind === 'thread' && route().threadId === ch.data.id) navigate('#/');
  if (ch.type === 'connection') {
    if (client.connection === 'reconnecting' && client.attempts === 1) say('Connection lost. Reconnecting.');
    if (client.connection === 'open' && ch.was === 'reconnecting') say('Reconnected.');
  }
  setAttention(needsYou().length, current?.view === 'thread' ? (client.state.threads[current.threadId]?.title ?? 'Postbox') : 'Postbox');
});

// ── Hover cards: citations and glossary terms ───────────────────────────────────────────

initHoverCards(hoverContent);

// ── Boot ────────────────────────────────────────────────────────────────────────────────

addEventListener('hashchange', () => {
  shownOr(root, render);
  focusAddressed();
});
// Asked to open what’s already open (Work at the same turn): go there again.
addEventListener('pb-pane', (e) => {
  const r = route();
  if (pane && current?.view === 'thread' && r.threadId === current.threadId) pane.set(r, /** @type {CustomEvent} */ (e).detail);
});
// view_app’s capture page is one picture of an app, and stays as it loaded.
if (!CAPTURE) client.loadsInstead = loadsInstead;
try {
  await load();
  applyTheme();
  // view_app’s capture page shows one app and nothing else: no stream, no report that a thread is open (#95).
  if (CAPTURE) await mountCapture(root);
  else {
    connect();
    render();
    focusAddressed();
    // After the first paint, so the lag log costs the page’s start nothing (#821).
    requestAnimationFrame(() => setTimeout(startLagLog, 0));
  }
} catch (e) {
  root.replaceChildren(h('div', { style: { padding: '24px' } }, h('h1.title', 'Postbox couldn’t start'), h('p', e.message)));
}
