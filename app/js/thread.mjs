// The conversation view: transcript, composer, and the panel beside it for topic threads (yours, forked from a
// message) and side threads (between agents).

import { renderMarkdown } from '/shared/markdown.mjs';
import { resolveCommand } from '/shared/slash-line.mjs';
import { laterParts } from './activity-live.mjs';
import { activityParts, drawnStale, hasRecord, paintActivity, paintPatch } from './activity-paint.mjs';
import { afterPress } from './after-press.mjs';
import { agentMarkdown, handles, markTerms, paintAgentMarkdown, usesTerm } from './agent-markdown.mjs';
import { paintOfflineQueue } from './agent-queue.mjs';
import { allowedCallLine } from './allowed-call.mjs';
import { amendedNote } from './amended.mjs';
import { enhanceMarkdown, releaseApps, renderAppItem } from './apps.mjs';
import { attChip } from './attachment-chip.mjs';
import { renderBlock } from './blocks.mjs';
import { stopsChild } from './child-agents.mjs';
import { api, busy, client, hrefOf, itemsOf, pageConfig, placeIn, S, sessionsAt, sessionsOf, sideSessionsOf, stopSession, threadLink } from './client.mjs';
import { commandBlock } from './command-block.mjs';
import { describeStop, notOnHost, stopNoteEl } from './composer-host.mjs';
import { placeholderRoom } from './composer-placeholder.mjs';
import { quotaLine, releaseQuotaLine } from './composer-quota.mjs';
import { recallSent } from './composer-recall.mjs';
import { runsIn } from './composer-runs-in.mjs';
import { fitDraft } from './composer-size.mjs';
import { suggested } from './composer-suggestion.mjs';
import { addressLine, addressSig, commandHint, hintMode, placeholderFor, refusal } from './composer-to.mjs';
import { chipNote, removeChip, sentAttachment, uploadFiles } from './composer-uploads.mjs';
import { fill, h, icon, syncList, trusted } from './dom.mjs';
import { draftAttachments } from './draft-attachments.mjs';
import { ahead, draftKey, putBack } from './draft-back.mjs';
import { appSig, drawnApp } from './drawn-app.mjs';
import { failedCallout } from './failed-actions.mjs';
import { goToItem } from './go-to-item.mjs';
import { focusComposer, hopBlock } from './hop-card.mjs';
import { drawnOr } from './item-boundary.mjs';
import { asArticle, countItems, nameOnFocus, numberedIn } from './item-places.mjs';
import { beyondItem, showBeyond } from './item-ranges.mjs';
import { keepLive } from './md-enhance.mjs';
import { agentMenu, agentsFor } from './mention-menu.mjs';
import { messageActions } from './message-actions.mjs';
import { closeThread, grow, loaded, more, openThread, refresh, toFirst, toLast } from './open-threads.mjs';
import { handOff, outbox, outboxWait, pressSendNow, sending, sendMessage } from './outbox.mjs';
import { placed, placeOf, placing } from './page-place.mjs';
import { denialBlock, permissionBlock, toolAskBlock } from './permission-cards.mjs';
import { openPermissions } from './permissions.mjs';
import { pressing, still } from './press-still.mjs';
import { hostOf } from './remote.mjs';
import { processStoppedTag, stoppedSaid, stoppedTag } from './reply-stop.mjs';
import { ask } from './requests.mjs';
import { holdFocus, holdItemFocus, replaceTranscriptItem } from './rerender-state.mjs';
import { adopt, clearBut, keepable, noteDrawn, standIn } from './resync-keep.mjs';
import { backInPlace, hasFull, redrawnFull } from './review-full.mjs';
import { findMark, noteOf } from './review-mark.mjs';
import { versionOf } from './review-marks.mjs';
import { keepSelected } from './review-selection.mjs';
import { ringFor } from './ring.mjs';
import { boilerplateDesc, confirmDelete, openAttachSession, openFolderPicker, openNewAgent, openRename, openSettings } from './sheets.mjs';
import { sideActive, sideLine, sideSig } from './side-line.mjs';
import { drawsNothing, namesSpeaker } from './speaker-line.mjs';
import { moveSpeakerLine, who } from './speaker-who.mjs';
import { systemLine } from './system-line.mjs';
import { failedOnHost, hostChanged, hostEnd, hostTurnsList, markRemote } from './thread-host.mjs';
import { threadMenu } from './thread-menu.mjs';
import { announceStreaming, openMenu, say, toast } from './ui.mjs';
import { viewAskBlock } from './view-ask-card.mjs';
import { keepUsed } from './view-jump.mjs';
import { drawUntilPainted } from './view-skip.mjs';
import { mountView } from './view-state.mjs';
import { welcome } from './welcome.mjs';
import { wentBackNote } from './went-back.mjs';
import { wentToAllNote } from './went-to-all.mjs';
import { createWindow } from './window.mjs';
import { windowOn } from './window-flag.mjs';
import { focusedItem, keepFocused } from './window-keep.mjs';
import { replaced as replacedNode } from './window-shrink.mjs';
import { workList } from './work-list.mjs';
import { fillWorkRow } from './working-rows.mjs';

export { focusComposer } from './hop-card.mjs';

/** Where a shell line runs when the conversation has no folder: the agent’s own workspace, unless it’s a mock. */
const workspaceLine = (se, here) =>
  se ? ['Runs in ', h('b', se.handle), '’s own workspace', here ?? ',', ' as you, with Enter. '] : 'This conversation has no folder to run commands in. ';

// ── Transcript ──────────────────────────────────────────────────────────────────────────

/** A live transcript for one thread. Returns { el, settle, scrollToEnd, setJump, destroy }. */
export function mountTranscript(threadId, { inPanel = false } = {}) {
  const el = h('div.transcript', { id: inPanel ? null : 'main', tabindex: '-1', 'aria-label': 'Conversation', dataset: { thread: threadId } });
  const nodes = new Map();
  const pending = new Set();
  let raf = 0;
  let gone = false;
  const was = placeOf(threadId, inPanel);
  // At the end of the transcript, one row per agent that’s thinking, calling tools or waiting on its background work
  // (#189): what it’s on right now, and a glimpse of its thinking. It goes while the agent writes, since the reply
  // itself shows then. It sits in the message column, like the messages (#83).
  const working = h('div.working.col', { 'aria-hidden': 'true' });
  const paintWorking = () => {
    // The agents whose turn is here: a conversation’s, unless its turn is in a side thread, and in a side thread, any
    // session answering in it (#110).
    const busy = sessionsAt(threadId).filter(
      (se) => !se.retiredFork && (se.state === 'think' || se.state === 'tool') && (!se.sideTurn || se.sideTurn.threadId === threadId),
    );
    syncList(
      working,
      busy,
      (se) => se.id,
      (se) => {
        const row = h('div.work-row', ringFor(se, 'xs'), h('div.work-text'));
        fillWorkRow(row, se, threadId);
        return row;
      },
      (row, se) => fillWorkRow(row, se, threadId),
    );
    el.append(hostTurns.el, working); // keep them last
    // A running turn’s steps fit its share of the screen, which changes as agents start and finish (activity-live.mjs).
    for (const it of shown()) if (drawnStale(nodes.get(it.id), it, threadId)) redraw(it.id);
  };
  // Above them, a turn on a host Postbox asked to stop and the host hasn’t confirmed it stopped (#120).
  const hostTurns = hostTurnsList(threadId);

  const draw = (/** @type {import('/shared/stored-types.mjs').Item} */ it, /** @type {import('/shared/stored-types.mjs').Item | null | undefined} */ prev) => {
    const ctx = { threadId, kind: S().threads[threadId]?.kind, rerender: () => redrawForPerson(it.id), answered };
    const node = renderItem(it, prev, ctx);
    messageActions(node, it, ctx);
    node.dataset.key = it.id;
    const drawn = S().apps[String(drawnApp(it))];
    if (drawn) node.dataset.appSig = appSig(drawn, it);
    if (it.kind === 'agent') markRemote(node, it);
    noteDrawn(node, it, prev);
    node.classList.add('item');
    if (!node.hasAttribute('tabindex')) node.tabIndex = -1;
    if (!inPanel) asArticle(node);
    return node;
  };
  // An item whose drawing throws shows as a line that says so, and the rest draw (item-boundary.mjs).
  const render = (/** @type {import('/shared/stored-types.mjs').Item} */ it, /** @type {import('/shared/stored-types.mjs').Item | null | undefined} */ prev) =>
    drawnOr(it, () => draw(it, prev), { article: !inPanel });
  const rerender = (id) => {
    const list = itemsOf(threadId);
    const i = placeIn(threadId, id);
    const old = nodes.get(id);
    // A review full screen stays on the page until it closes, though a revision moved it past what’s loaded (#2217).
    const it = i < 0 && hasFull(old) ? showBeyond(client.ranges.get(threadId), threadId, id) : list[i];
    const prev = i < 0 ? list.at(-1) : list[i - 1];
    // An item outside the window isn’t on the page; it draws from the state when it’s mounted.
    if (!it || (win && !nodes.has(id))) return;
    // Keep focus, and the caret, inside a block that’s being edited.
    const back = holdFocus();
    const n = render(it, prev);
    if (redrawnFull(old, n)) {
      noteDrawn(/** @type {HTMLElement} */ (old), it, prev);
      return back();
    }
    replaceTranscriptItem(old, n, view);
    nodes.set(id, n);
    if (old && win) replacedNode(win, old, n);
    back();
    // An item that now draws nothing, or something again, moves the speaker line to or from the one after it (#1654),
    // in place where it can, so an app there keeps its frame.
    if (old && old.hidden !== n.hidden && list[i + 1]) speakerLine(list, i + 1);
  };
  // Drawn again whole, a reply’s links and buttons are new nodes, and a press that began on one isn’t a click: under a
  // press on the page it waits, and draws from the state when the press ends (after-press.mjs, #2726).
  const redraw = (/** @type {string} */ id) => afterPress(`${inPanel}:${threadId}:${id}`, () => gone || rerender(id));
  /** The person answered something here: focus goes to the message box, and the view back to its end if a field stopped that. */
  const answered = () => {
    focusComposer();
    view.answered();
  };
  /** The person asked for it, in the item: what they used there stays where it is (view-jump.mjs). */
  const redrawForPerson = (/** @type {string} */ id) => {
    const old = nodes.get(id);
    if (old) keepUsed(old);
    rerender(id);
  };
  /** The item at i follows another item now: its speaker line, in place where it can be, else the item drawn again. */
  const speakerLine = (/** @type {import('/shared/stored-types.mjs').Item[]} */ list, /** @type {number} */ i) =>
    moveSpeakerLine(nodes.get(list[i].id), list[i], list[i - 1], threadId) || rerender(list[i].id);
  // The nodes a rebuild keeps where they are, while it runs (resync-keep.mjs, #987).
  let held = new Map();
  const mountAt = (/** @type {import('/shared/stored-types.mjs').Item[]} */ list, /** @type {number} */ i) => {
    const n = held.has(list[i].id) ? standIn(list[i].id) : render(list[i], list[i - 1]);
    nodes.set(list[i].id, n);
    return n;
  };
  const appendNew = (
    /** @type {import('/shared/stored-types.mjs').Item[]} */ list,
    /** @type {number} */ i,
    /** @type {HTMLElement | null} */ drawn = null,
  ) => {
    if (drawn) nodes.set(list[i].id, drawn);
    // Drawn, it’s at the end already: put there again, its frames would load again.
    const n = drawn ?? el.appendChild(mountAt(list, i));
    win?.observe(n);
  };
  /** @type {ReturnType<typeof createWindow>} */
  let win = null;
  /** The items on the page: with a window, only the mounted ones; the rest draw from the state when they mount. */
  const shown = () => {
    const list = itemsOf(threadId);
    if (!win) return list;
    return [...nodes.keys()].map((id) => list[placeIn(threadId, id)]).filter(Boolean);
  };
  const all = (/** @type {string | null} */ anchorKey = was?.anchor?.key ?? null, /** @type {any} */ kept = null) => {
    held = keepable(el, nodes, itemsOf(threadId), (id) => placeIn(threadId, id));
    clearBut(el, held);
    nodes.clear();
    win?.destroy();
    const list = itemsOf(threadId);
    // Until its items are loaded (open-threads.mjs, #1155), a conversation shows nothing rather than its welcome.
    if (!list.length && !inPanel && loaded(threadId)) {
      el.append(welcome(threadId, sendMessage));
      return;
    }
    // A long conversation mounts only what’s around you, behind its flag (window.mjs, #866); else every item. One with
    // more on the server than is loaded has a window too, which loads the next range at its edges.
    const edges = {
      more: (/** @type {'before' | 'after'} */ side) => more(threadId, side),
      // Let go (Home, End or a jump placed kept items meanwhile), the edge is still to load: the window on the page now goes on.
      grow: (/** @type {'before' | 'after'} */ side) => void grow(threadId, side).then((passed) => passed && win?.scrolled()),
      edge: (/** @type {'before' | 'after'} */ side) => (side === 'before' ? toFirst(threadId) : toLast(threadId)),
    };
    // Each item is mounted from the list as it is then: a range that joins it makes a new one (item-ranges.mjs, place).
    win = createWindow({ el, key: `${inPanel}:${threadId}`, list, anchorKey, inPanel, nodes, edges, mount: (i) => mountAt(itemsOf(threadId), i) });
    if (win) win.build();
    else for (let i = 0; i < list.length; i++) el.append(mountAt(list, i));
    // The nodes kept go in their places, then the item that had focus, in its range or as an island (window-keep.mjs).
    adopt(el, held, nodes, win);
    held = new Map();
    if (win) keepFocused(win, kept);
    hostTurns.paint();
    paintWorking();
  };
  /**
   * A range loaded past an edge of the list joins the window where it is, with nothing on the page drawn again (#2101,
   * window-extend.mjs); says whether it did. The item that was first now follows one, so its speaker line can change,
   * and drawn again for it, it keeps focus (#866’s W5).
   * @param {'before' | 'after' | 'replace'} how
   */
  const joinedRange = (how) => {
    const first = win?.entry.ids[0];
    if (!win?.joined(how, itemsOf(threadId))) return false;
    if (how === 'before' && first && nodes.has(first)) {
      const back = holdItemFocus(nodes.get(first));
      speakerLine(itemsOf(threadId), placeIn(threadId, first));
      back(nodes.get(first));
    }
    return true;
  };
  openThread(threadId);
  all();
  const view = mountView({ el, inPanel, nodes, was, marks: { note: noteOf, find: findMark } });
  placing(threadId, inPanel, view.keep);
  // The main pane skips items off screen, whose contents then leave the accessibility tree, so each says its place
  // (#1048, item-places.mjs), counted again as the conversation grows, mounted or not (#866).
  const recount = inPanel ? null : countItems(el, numberedIn(threadId));
  if (!inPanel) nameOnFocus(el);

  // Whether an update moved a review full screen to the end: it stays where it is until it closes (backInPlace).
  let moved = false;
  backInPlace(el, nodes, {
    isMoved: () => moved,
    rebuild: (id) => {
      const at = placeIn(threadId, id) >= 0 ? id : itemsOf(threadId).findLast((it) => it.kind === 'moved' && it.itemId === id)?.id;
      heard({ type: 'load', data: { anchor: at } });
      return at;
    },
  });
  const heard = (/** @type {any} */ ch) => {
    // A resync that couldn’t load this conversation’s items loads them now, and with the window turned off, all of them.
    const partial = more(threadId, 'before') || more(threadId, 'after');
    if (ch.type === 'load' && (!loaded(threadId) || (!windowOn() && partial))) void refresh(threadId);
    if (ch.type === 'range' && ch.data.threadId === threadId && joinedRange(ch.data.how)) return;
    if (ch.type === 'load' || (ch.type === 'range' && ch.data.threadId === threadId)) {
      moved = false;
      const back = holdFocus();
      const select = keepSelected(el);
      // Rebuilt around where you are now, or the item the range was loaded to go to (Home), with the item that has focus.
      all(ch.data?.anchor ?? view.keep()?.anchor?.key ?? null, focusedItem(el));
      // Placed short of the newest item to go to one, the view holds it rather than following the end.
      view.rebuilt(more(threadId, 'after') ? (ch.data?.anchor ?? null) : null);
      back();
      select();
      return;
    }
    const d = ch.data;
    if (['item.add', 'item.beyond', 'item.move'].includes(ch.type) && d.threadId === threadId) recount?.();
    if (ch.type === 'item.add' && d.threadId === threadId) {
      if (nodes.size === 0) el.replaceChildren();
      // A new message takes the place of any height held below the last one.
      view.release();
      const list = itemsOf(threadId);
      if (!win || win.added(d.item)) appendNew(list, list.length - 1);
      paintWorking();
      view.grew();
    } else if (ch.type === 'item.beyond' && d.threadId === threadId) {
      // Added past what’s loaded, while you read higher up (item-ranges.mjs): it counts on the pill.
      view.grew();
    } else if (ch.type === 'item.move' && d.threadId === threadId) {
      // An update brought an app or a block to the newest point (#49, #92). Its stub takes its old place, the same
      // height a line takes, and what you were reading stays put: if that was the item, the stub holds its place.
      if (hasFull(nodes.get(d.id))) {
        moved = true;
        return rerender(d.id);
      }
      const list = itemsOf(threadId);
      const at = placeIn(threadId, d.stub.id);
      const back = holdFocus();
      // Drawn while the old one is on the page, so its diagrams and videos move to it (keepLive),
      // and on the page at its real size before the old one goes: a page shorter in between clamps the view, which then
      // reads as the person’s scroll (#2243).
      const drawn = nodes.has(d.id) && !d.past && (!win || win.to === win.total) ? render(list[list.length - 1], list[list.length - 2]) : null;
      if (drawn) {
        drawUntilPainted(drawn);
        el.append(drawn);
        keepLive(/** @type {HTMLElement} */ (nodes.get(d.id)), drawn);
      }
      if (!win || nodes.has(d.id)) {
        const stub = render(d.stub, list[at - 1]);
        nodes.get(d.id)?.replaceWith(stub);
        nodes.set(d.stub.id, stub);
      }
      nodes.delete(d.id);
      view.moved(d.id, d.stub.id, drawn?.querySelector('.rv-box') ? drawn : null);
      // The message after it now follows the stub, so whether it names its speaker can change.
      if (list[at + 1] && list[at + 1].id !== d.id) speakerLine(list, at + 1);
      view.release();
      // Moved past what's loaded, while you read higher up (item-ranges.mjs): its stub alone; it counts on the pill.
      if (d.past) win?.restub(d.stub, d.id);
      else if (!win || win.moved(d.stub, list[list.length - 1])) appendNew(list, list.length - 1, drawn);
      back();
      paintWorking();
      view.grew();
    } else if (ch.type === 'item.patch' && d.threadId === threadId) {
      // A step changes only the reply’s activity list (#573); anything else draws the reply again.
      const it = itemsOf(threadId)[placeIn(threadId, d.id)];
      if (!d.reaction && !paintPatch(nodes.get(d.id), it, threadId, d)) redraw(d.id);
      for (const id of laterParts(d, threadId, shown())) if (!paintActivity(nodes.get(id), itemsOf(threadId)[placeIn(threadId, id)], threadId)) redraw(id);
    } else if (ch.type === 'item.text' && d.threadId === threadId) {
      pending.add(d.id);
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          for (const id of pending) updateText(id);
          pending.clear();
        });
    } else if (ch.type === 'glossary' && (d.threadId === threadId || d.threadId === S().threads[threadId]?.parentId)) {
      for (const it of shown())
        if (it.kind === 'agent' && usesTerm(it, d.entry, nodes.get(it.id)))
          afterPress(`${inPanel}:${threadId}:${it.id}:terms`, () => gone || updateText(it.id, true));
    } else if (ch.type === 'session') {
      // An agent at work here may not be one of this thread’s own (#110): its turn is in it.
      paintWorking();
      for (const it of shown()) if (it.kind === 'sidelink' && nodes.get(it.id)?.dataset.sideSig !== sideSig(sideActive(it.sideThreadId))) redraw(it.id);
    } else if (ch.type === 'app') {
      // Only what changes the frame re-renders it, for an app and an app review alike: a new version, a version picked,
      // the check’s result, or retiring (#193). A review shown while its app was being checked draws the result (#857),
      // and keeps its draft, which lives outside the node. Saved state never re-renders: the running app already has it,
      // and reloading would make it save again.
      // Under a press on the page, they wait for it to end, and draw from the state then (after-press.mjs, #2705).
      afterPress(nodes, drawApps);
    }
    hostChanged(ch, threadId, nodes, redraw, hostTurns);
  };
  const off = client.on(heard);
  // Over the mounted items only (#866, W3): an item off the page draws from the state when it mounts.
  const drawApps = () => {
    for (const it of gone ? [] : shown()) {
      const app = S().apps[String(drawnApp(it))];
      const sig = app && appSig(app, it);
      if (!sig || nodes.get(it.id)?.dataset.appSig === sig) continue;
      rerender(it.id);
      const fresh = nodes.get(it.id);
      if (fresh) fresh.dataset.appSig = sig;
    }
  };

  const updateText = (id, force = false) => {
    // undefined when it's gone, as find() gave; one past what's loaded is kept apart (item-ranges.mjs, keepBeyond)
    const it = itemsOf(threadId)[placeIn(threadId, id)] ?? beyondItem(client.ranges.get(threadId), threadId, id);
    const node = nodes.get(id);
    if (!it) return;
    // A reply the window hasn’t mounted, while you read higher up, is still heard as it streams (#866).
    if (!node) {
      if (!force) announceStreaming(it.id, it.text, it.status !== 'streaming', it.handle);
      return;
    }
    const box = node.querySelector(':scope > .md');
    if (!box) {
      rerender(id);
      return;
    }
    paintAgentMarkdown(box, it, threadId);
    if (it.status !== 'streaming') enhanceMarkdown(box);
    if (!force) announceStreaming(it.id, it.text, it.status !== 'streaming', it.handle);
  };

  return {
    el,
    settle: view.settle,
    /**
     * To the end. If the window has moved away from the newest item (#866), it’s mounted first, and the view goes there
     * at once: a smooth scroll would cross a blank spacer. @param {boolean} [smooth]
     */
    scrollToEnd: (smooth) => {
      // Holding an older range than the newest (a jump far up), the latest goes in first (kept since Home, or loaded).
      if (more(threadId, 'after')) return void toLast(threadId).then(() => view.scrollToEnd(false));
      const last = itemsOf(threadId).at(-1);
      const away = !!win && !!last && win.to < win.total;
      if (away) win?.reach(last.id);
      return view.scrollToEnd(!!smooth && !away);
    },
    setJump: view.setJump,
    destroy() {
      off();
      gone = true;
      closeThread(threadId);
      win?.destroy();
      const where = view.keep();
      view.destroy();
      // Once its elements have left the page, its apps are let go (#930). Every view with apps, the side panel’s and
      // the pane’s too, destroys its transcript, so this one call covers them all.
      queueMicrotask(releaseApps);
      placed(threadId, inPanel, where);
    },
  };
}

/**
 * @param {import('/shared/stored-types.mjs').Item} it @param {import('/shared/stored-types.mjs').Item | null | undefined} prev
 * @param {{ threadId: string, kind?: string, rerender: () => void, answered: () => void }} ctx
 */
function renderItem(it, prev, ctx) {
  const showWho = namesSpeaker(it, prev, ctx.threadId);
  switch (it.kind) {
    case 'user': {
      const user = /** @type {import('/shared/stored-types.mjs').UserItem} */ (it);
      return h(
        'div.col.turn.me',
        showWho ? who(user, { you: true }) : null,
        h(
          'div.me-card',
          h('div.md', { html: trusted(renderMarkdown(user.text ?? '', { mentions: handles() })) }),
          user.attachments?.length ? h('div.attachments', user.attachments.map(attChip)) : null,
        ),
        // Removed from every agent’s queue before one read it (#1404): it stays where it was said, marked.
        user.removed
          ? h('span.stopped-tag', 'Removed before any agent read it')
          : wentToAllNote(/** @type {import('/shared/stored-types.mjs').UserItem} */ (user)),
      );
    }
    case 'agent': {
      const reply = /** @type {import('/shared/stored-types.mjs').AgentItem} */ (it);
      // Replayed whole from the host after a restart (#120), or only steps whose record shows with the words: nothing.
      if (drawsNothing(reply, ctx.threadId)) return h('div.col.replaced', { hidden: true });
      const node = h(
        'div.col.turn',
        showWho ? who(reply, ctx) : null,
        ...activityParts(reply, ctx.threadId),
        reply.text || reply.status === 'streaming' ? h('div.md') : null,
        amendedNote(reply),
        // The pictures it made and opened in this turn (server/opened-pictures.mjs).
        reply.attachments?.length ? h('div.attachments', reply.attachments.map(attChip)) : null,
        // What the turn changed, ran and published, under its last reply (#132, #195), leading to Work.
        reply.work ? workChip(reply, ctx) : null,
        hostEnd(reply, ctx.threadId),
        wentBackNote(reply),
        wentToAllNote(/** @type {import('/shared/stored-types.mjs').AgentItem} */ (reply)),
        reply.status === 'stopped' && !reply.note ? stoppedTag(reply) : null,
        reply.processStopped && reply.status !== 'stopped' ? processStoppedTag(reply.processStopped) : null,
        reply.status === 'failed' && !failedOnHost(reply) ? failedCallout(ctx.threadId, it, failureText(reply.error)) : null,
        reply.status === 'retried' ? h('span.stopped-tag', 'Retried below') : null,
        reply.sources?.length
          ? h(
              'details.sources',
              { open: true },
              h('summary', `Sources · ${reply.sources.length}`),
              h(
                'ol',
                reply.sources.map((s, i) =>
                  h(
                    'li',
                    { id: `src-${reply.id}-${i + 1}` },
                    s.authors ? `${s.authors.split(',')[0]}${s.authors.includes(',') ? ' et al.' : ''} ` : '',
                    s.year ? `(${s.year}). ` : '',
                    h('i', s.title),
                    '. ',
                    s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.url.replace(/^https?:\/\//, '')) : null,
                  ),
                ),
              ),
            )
          : null,
      );
      const box = node.querySelector(':scope > .md');
      if (box) {
        paintAgentMarkdown(box, it, ctx.threadId);
        if (reply.status !== 'streaming') queueMicrotask(() => enhanceMarkdown(box));
      }
      return node;
    }
    case 'block': {
      const blockItem = /** @type {import('/shared/stored-types.mjs').BlockItem} */ (it);
      if (blockItem.valid && blockItem.block?.type === 'app') {
        // Named like any other block (#88). Only the agent that wrote an app can update it, so this is also who
        // made each version.
        return h(
          'div.wide',
          showWho ? h('div.col', who(blockItem, ctx)) : null,
          renderAppItem(blockItem, ctx),
          blockItem.work ? workChip(blockItem, ctx) : null,
        );
      }
      // revision: the one the person answered (#123); a card’s or table’s action doesn’t say.
      const act = async (action, values, revision) => {
        // An app review’s answer, a dismissal too (#2217), says which version of its app the page shows: the one it’s
        // measured against (#2214).
        const sent =
          blockItem.block?.format === 'app' && ['submit', 'dismiss'].includes(action) ? { ...values, shownVersion: versionOf(blockItem.block, false) } : values;
        const r = await api(`/api/threads/${ctx.threadId}/items/${blockItem.id}/act`, { action, values: sent, revision });
        // A thread’s resolve or reopen keeps focus on the thread’s control (#2215); an answer hands it to the composer.
        if (action !== '@status') ctx.answered();
        return r;
      };
      return h('div.col.turn', showWho ? who(blockItem, ctx) : null, renderBlock(blockItem, { ...ctx, act }), blockItem.work ? workChip(blockItem, ctx) : null);
    }
    case 'voice': {
      const voice = /** @type {import('/shared/stored-types.mjs').VoiceItem} */ (it);
      // An app’s summary is its own wording, so it shows beside your line as a quote from the app, never in your
      // voice (#51).
      return h(
        voice.standIn ? 'div.col.turn.stand-in' : 'div.col.turn.me', // the stand-in’s answer is never in your voice (#2590)
        h('span.voice', icon('thread', 'i-sm'), voice.text),
        voice.quote ? h('span.app-says', 'The app’s summary: ', h('q', voice.quote)) : null,
      );
    }
    case 'shared': {
      const shared = /** @type {import('/shared/stored-types.mjs').SharedItem} */ (it);
      // A reply or a summary sent back from a topic or side thread, by you or by an agent itself (#128, #382). Its agents
      // read it at the start of their next turn. It’s drawn as an agent’s reply is (#99), with the glossary of the
      // thread it was written in while that thread is there, and its terms look their cards up there too.
      const from = S().threads[String(shared.fromThreadId)] ? String(shared.fromThreadId) : ctx.threadId;
      const node = h(
        'div.col.turn',
        h(
          'div.shared-card',
          h(
            'div.shared-head',
            icon('thread', 'i-sm'),
            h(
              'span.grow',
              shared.summary ? 'Summary of the thread ' : 'From the thread ',
              h('b', `“${shared.fromTitle}”`),
              ` · ${shared.agent ? `posted by ${shared.handle}` : shared.handle || 'you'}`,
            ),
            S().threads[String(shared.fromThreadId)] ? h('a.small', { href: hrefOf(String(shared.fromThreadId)) }, 'Open thread') : null,
          ),
          h('div.md', { html: trusted(agentMarkdown(shared, from)), dataset: { thread: from } }),
        ),
        wentToAllNote(shared),
      );
      const box = node.querySelector('.shared-card > .md');
      markTerms(box, from);
      queueMicrotask(() => enhanceMarkdown(box));
      return node;
    }
    case 'system':
      return systemLine(/** @type {import('/shared/stored-types.mjs').SystemItem} */ (it), ctx);
    case 'sidelink':
      return sideLine(/** @type {import('/shared/stored-types.mjs').SideLinkItem} */ (it), ctx);
    case 'hop':
      return hopBlock(/** @type {import('/shared/stored-types.mjs').HopItem} */ (/** @type {unknown} */ (it)), ctx);
    case 'permission':
      return permissionBlock(/** @type {import('/shared/stored-types.mjs').PermissionItem} */ (it), ctx);
    case 'command':
      return commandBlock(/** @type {import('/shared/stored-types.mjs').CommandItem} */ (it), ctx);
    case 'denial':
      return denialBlock(/** @type {import('/shared/stored-types.mjs').DenialItem} */ (it), ctx);
    case 'toolask':
      return toolAskBlock(/** @type {import('/shared/stored-types.mjs').ToolAskItem} */ (it), ctx);
    case 'viewask':
      return viewAskBlock(/** @type {import('/shared/stored-types.mjs').ViewAskItem} */ (it), ctx);
    case 'allowedcall':
      return allowedCallLine(/** @type {import('/shared/stored-types.mjs').AllowedCallItem} */ (it), ctx);
    case 'moved':
      return movedLine(/** @type {import('/shared/stored-types.mjs').MovedItem} */ (it), ctx);
    case 'proposal':
      return proposalBlock(/** @type {import('/shared/stored-types.mjs').ProposalItem} */ (it), ctx, showWho);
    default:
      // A kind this Postbox no longer draws, from an older data folder, shows the plain line the server gave it.
      return h('div.col.small.dim', typeof it.text === 'string' ? it.text : `Unknown item “${it.kind}”.`);
  }
}

/** A turn’s list from the work ledger (#132, #195), leading to Work, headed by its line unless its record says it. */
/** @param {import('/shared/stored-types.mjs').Item} it @param {{threadId: string}} ctx */
function workChip(it, ctx) {
  const t = S().threads[ctx.threadId];
  const conv = (t?.kind === 'side' || t?.kind === 'topic') && t.parentId ? t.parentId : ctx.threadId;
  const s = S();
  const folders = [s.projects?.[String(s.threads[conv]?.projectId)]?.folder, s.personas?.[String(s.sessions?.[String(it.sessionId)]?.personaId)]?.folder];
  return workList(it, conv, folders, !hasRecord(it, ctx.threadId));
}

function failureText(msg = 'This reply didn’t finish.') {
  const m = msg.match(/^(.*?[.!?])\s+([\s\S]*)$/);
  return m ? [h('b', m[1]), ' ', m[2]] : [h('b', msg)];
}

/**
 * Where an app or a block was before an update brought it to the newest point (#49, #92): one line that leads to it.
 * There’s one live copy, below; this only says it moved.
 */
/** @param {import('/shared/stored-types.mjs').MovedItem} it @param {{ threadId: string }} ctx */
function movedLine(it, ctx) {
  const live = placeIn(ctx.threadId, it.itemId) >= 0;
  const line = h(
    'div.col.sys-line.moved',
    icon('down', 'i-sm'),
    h('span', h('b', it.title), it.what === 'app' ? ` · updated to v${it.v} below` : ' · asked again below'),
    live
      ? h(
          'button.btn.sm.ghost',
          {
            type: 'button',
            // The name starts with the words on the button, so saying what you see presses it (WCAG 2.5.3).
            'aria-label': `Go to it: ${it.title}`,
            onclick: (e) => goToItem(e, /** @type {string} */ (it.itemId)),
          },
          'Go to it',
        )
      : null,
  );
  // A turn’s list stays here when the item that carried it moved on (#195).
  return it.work ? h('div.col', line, workChip(it, ctx)) : line;
}

const BACKEND_NAMES = {
  'claude-code': 'Claude Code',
  'kiro-cli': 'Kiro CLI',
  'antigravity-cli': 'Antigravity CLI',
  codex: 'Codex',
  mock: 'Mock agent',
};

/** @param {import('/shared/stored-types.mjs').ProposalItem} it @param {{ threadId: string, kind?: string }} ctx @param {boolean} showWho */
function proposalBlock(it, ctx, showWho) {
  const p = it.proposal;
  if (!p) throw new Error('Proposed teammate is missing.');
  if (!Array.isArray(p.tools)) throw new Error('Proposed tools are missing.');
  if (!Array.isArray(it.extraTools)) throw new Error('Extra tools are missing.');
  const extraTools = it.extraTools;
  const open = it.status === 'open';
  const act = (action) =>
    api(`/api/threads/${ctx.threadId}/items/${it.id}/act`, { action })
      .then(focusComposer)
      .catch((e) => e.code === 'answered' || toast({ title: 'That didn’t go through', text: e.message, level: 'blocking' }));
  return h(
    'div.col.turn',
    showWho ? who(it, ctx) : null,
    h(
      'div.block',
      { role: 'group', class: open ? '' : 'answered', style: open ? { borderColor: 'var(--accent)' } : {} },
      h('div.block-head', icon('spark'), h('span.title.grow', `New teammate: ${p.handle}`), h('span.kind', `Proposed by ${it.handle}`)),
      h(
        'div.block-body',
        h('p', String(p.description ?? '')),
        h(
          'dl.facts',
          h('dt', 'Runs on'),
          h('dd', BACKEND_NAMES[S().personas[S().sessions[String(it.sessionId)]?.personaId]?.backend] ?? 'Mock agent', ', asking before anything risky'),
          h('dt', 'Tools'),
          h(
            'dd',
            h(
              'div.chips',
              p.tools.map((t) => h('span.pill', { style: extraTools.includes(t) ? { borderColor: 'var(--accent)' } : {} }, h('b', { class: 'mono' }, t))),
            ),
            extraTools.length
              ? h(
                  'span.err',
                  { style: { color: 'var(--accent)' } },
                  icon('warn'),
                  `${extraTools.join(', ')} ${extraTools.length === 1 ? 'is' : 'are'} more than ${it.handle} has. Creating ${p.handle} grants ${extraTools.length === 1 ? 'it' : 'them'}.`,
                )
              : null,
          ),
          h('dt', 'Joins'),
          h('dd', `This ${ctx.kind === 'topic' ? 'topic thread' : ctx.kind === 'side' ? 'side thread' : 'conversation'}, with the recent messages as context`),
        ),
        !open ? h('span.answered-note', icon('check', 'i-sm'), it.status === 'created' ? `Created ${p.handle}` : 'Dismissed') : null,
      ),
      open
        ? h(
            'div.block-foot',
            h('button.btn', { type: 'button', onclick: () => act('create') }, `Create ${p.handle}`),
            h(
              'button.btn',
              { type: 'button', onclick: () => openNewAgent({ threadId: ctx.threadId, preset: p, onCreated: () => act('dismiss') }) },
              'Edit first',
            ),
            h('button.btn.ghost', { type: 'button', onclick: () => act('dismiss') }, 'Dismiss'),
          )
        : null,
    ),
  );
}

// ── Composer ────────────────────────────────────────────────────────────────────────────

/**
 * The plus menu’s “From the project folder”, for a project with a folder: a hosted one has none on the server to pick
 * from (designs/architecture/hosted.md, “What assumed one computer”).
 * @param {any} t  the thread @param {(path: string) => void} add
 */
function projectFileItems(t, add) {
  const folder = S().projects[t?.projectId]?.folder;
  if (!folder) return [];
  return [{ label: 'From the project folder', desc: folder, icon: 'folder', run: () => openFolderPicker(t.projectId, add) }];
}

export function mountComposer(threadId, { side = false } = {}) {
  const topic = S().threads[threadId]?.kind === 'topic';
  // / and ! (#67) live in a conversation’s own composer, not in a thread panel’s.
  const commands = !side && !topic;
  const key = draftKey(threadId);
  // The draft’s files are kept with its text (#849): the list is the thread’s, shared by each composer mounted for it.
  const draft = draftAttachments(threadId);
  const attachments = draft.list();
  let mention = /** @type {{ kind: string, start: number, query: string, index: number } | null} */ (null);
  const ta = h('textarea', {
    id: side ? 'side-input' : 'composer-input',
    rows: '1',
    'aria-label': topic ? 'Reply in thread' : side ? 'Message the side thread' : 'Message',
    autocomplete: 'off',
  });
  try {
    ta.value = localStorage.getItem(key) ?? '';
  } catch {}
  // One menu (#1437): add a file or an agent, and, in a conversation’s own composer, open the commands.
  const plus = h('button.btn.icon.ghost', {
    type: 'button',
    'aria-label': commands ? 'Add a file, an agent or a command' : 'Add a file or an agent',
    'aria-haspopup': 'menu',
    onclick: () => plusMenu(plus),
  });
  plus.append(icon('plus'));
  // The / menu (#67): Postbox’s commands and the agents’ skills, by typing / or from the menu above. Only in a
  // conversation’s own composer, where ! runs commands too.
  let slash = /** @type {{ query: string, index: number } | null} */ (null);
  // The agent skill or command picked.
  let slashTarget = /** @type {{ sessionId: string, handle: string, name: string, argumentHint: string } | null} */ (null);
  const openCommands = () => {
    if (!ta.value.startsWith('/')) ta.value = `/${ta.value.trimStart()}`;
    ta.focus();
    ta.setSelectionRange(1, 1);
    updateSlash();
    autosize();
  };
  const action = h('button.btn', { type: 'button' });
  const att = h('div.attachments', { role: 'group', 'aria-label': 'Attachments' });
  const queue = h('div.outbox');
  // Stop’s ask about background jobs (#129), one row per agent, until you answer it.
  const asks = h('div.outbox');
  /** @type {Map<string, { jobs: number, text: string, turnId?: string }>} asks the server returned before its session event arrives */
  const asked = new Map();
  const status = h('div');
  const hint = h('div.hint');
  const menuBox = h('div', { style: { position: 'relative' } });
  const file = h('input', {
    type: 'file',
    multiple: true,
    hidden: true,
    onchange: () => {
      void addFiles([...file.files]);
      file.value = '';
    },
  });

  const autosize = () => fitDraft(ta);
  /** What the hint’s address part depends on: the draft’s mentions, and whether there is a draft. */
  const toSig = () => `${addressSig(threadId, ta.value)}${ta.value.trim() ? '' : ' empty'}`;
  const save = () => {
    try {
      localStorage.setItem(key, ta.value);
    } catch {}
  };
  const thread = () => S().threads[threadId];
  // The composer’s Stop: an agent whose turn is here, the last speaker first.
  const busyOne = () =>
    sessionsAt(threadId)
      .filter((se) => busy(se) && (!se.sideTurn || se.sideTurn.threadId === threadId))
      .sort((a, _b) => (a.id === thread()?.lastSpeaker ? -1 : 1))[0];

  const addFiles = (/** @type {File[]} */ files) => uploadFiles(draft, files);
  function paintAtt() {
    att.replaceChildren(
      ...attachments.map((a) =>
        h(
          'span.att',
          h('span.thumb', icon(a.kind === 'project-file' ? 'folder' : /^image\//.test(a.type ?? '') ? 'image' : 'file', 'i-sm')),
          a.kind === 'project-file' ? a.path : a.name,
          chipNote(a),
          h(
            'button.btn.icon.sm.ghost',
            {
              type: 'button',
              'aria-label': `Remove ${a.kind === 'project-file' ? a.path : a.name}`,
              onclick: () => removeChip(draft, a),
            },
            icon('x', 'i-sm'),
          ),
        ),
      ),
    );
    // The hint too: a file attached or removed changes what Enter does with a / line (#546).
    paint();
  }

  function plusMenu(anchor) {
    const t = thread();
    const last = S().sessions[t?.lastSpeaker] ?? sessionsOf(threadId)[0];
    openMenu(
      anchor,
      [
        { heading: 'Add a file' },
        {
          label: 'Upload from computer',
          desc: side ? 'Or drop files on this thread' : 'Or drop files anywhere in the conversation',
          icon: 'upload',
          run: () => file.click(),
        },
        ...projectFileItems(t, (path) => {
          draft.add({ kind: 'project-file', path });
          focusComposer();
        }),
        'hr',
        { heading: 'New agent' },
        { label: 'From a boilerplate', desc: boilerplateDesc(), icon: 'agent', run: () => openNewAgent({ threadId }) },
        ...((pageConfig().adapters ?? []).includes('claude-code')
          ? [{ label: 'Attach a Claude Code session', desc: 'One you started in a terminal', icon: 'link', run: () => openAttachSession(t?.projectId) }]
          : []),
        ...(last
          ? [
              {
                label: 'Recommend one',
                desc: `${last.handle} drafts a teammate for this conversation`,
                icon: 'spark',
                run: () => sendMessage(threadId, `@${last.handle} please recommend a teammate for this conversation.`),
              },
            ]
          : []),
        ...(commands
          ? [
              'hr',
              { heading: 'Commands' },
              {
                label: 'Commands and skills',
                desc: 'Or type / in the message box',
                icon: h('span.cmd-glyph', { 'aria-hidden': 'true' }, '/'),
                run: openCommands,
              },
            ]
          : []),
      ],
      { placement: 'above', label: commands ? 'Add or run' : 'Add' },
    );
  }

  const clear = () => {
    ta.value = '';
    slashTarget = null;
    save();
    autosize();
    paint();
  };

  // ── / and ! (#67) ──
  /** The agent / and ! act for by default: the one the composer replies to. */
  const target = () => {
    const members = sessionsOf(threadId).filter((x) => !x.retiredFork);
    return members.find((x) => x.id === thread()?.lastSpeaker) ?? members[0] ?? null;
  };
  const isMock = (se) => S().personas[se?.personaId]?.backend === 'mock';
  /** Postbox’s own commands, which act on Postbox without a turn, for se: the agent named (#405), else target(). */
  /** @type {[string, string, (se?: any, named?: any) => unknown][]} */
  const POSTBOX = [
    ['permissions', 'Its mode, rules, folders and MCP servers', (se = target()) => openPermissions({ threadId, sessionId: se?.id })],
    // Its settings are edited in one place, its sheet.
    ['mode', 'Its permission mode, in its persona’s settings', (se = target()) => se && openSettings('personas', se.personaId)],
    ['model', 'Its model, in its persona’s settings', (se = target()) => se && openSettings('personas', se.personaId)],
    ['effort', 'Its effort, in its persona’s settings', (se = target()) => se && openSettings('personas', se.personaId)],
    ['add-dir', 'Let it work in another folder', (se) => addDir(se)],
    ['mcp', 'Its MCP servers: status, on or off', (se = target()) => openPermissions({ threadId, sessionId: se?.id, focus: 'mcp' })],
    ['compact', 'Summarize its context to make room', (se) => compact(se)],
    ['stop', 'Stop the agents that are working', (_se, named) => stopAll(named)],
    ['delete', 'Remove it from this room, or delete the conversation if it’s alone', (se = target()) => se && confirmDelete(se)],
    // Its title is edited in the room’s form in the main menu (#1735).
    ['rename', 'Rename this conversation, in its settings', () => openRename(threadId)],
  ];
  const POSTBOX_NAMES = new Set(POSTBOX.map(([n]) => n));
  // Those that only open a view, so an argument typed after one can go without it acting on anything else (#546).
  const POSTBOX_VIEWS = ['permissions', 'mode', 'model', 'effort', 'mcp'];
  function addDir(se = target()) {
    const projectId = thread()?.projectId;
    if (!se || !projectId) return;
    openFolderPicker(
      projectId,
      (path) =>
        api('/api/permissions/folders', { sessionId: se.id, path })
          .then((r) => toast({ title: `${se.handle} may work in ${r.path}`, text: 'From its next turn.' }))
          .catch((e) => toast({ title: 'Couldn’t add the folder', text: e.message, level: 'blocking' })),
      { folders: true },
    );
  }
  function compact(se = target()) {
    if (!se) return;
    if (isMock(se)) return toast({ title: 'Nothing to compact', text: `${se.handle} is a mock agent.` });
    void runAgentCommand(se, '/compact');
  }
  /** @param {{ id: string, handle: string } | null} [only] */
  function stopAll(only = null) {
    // In a conversation, Stop reaches its side threads too (#121), but not a turn in a topic thread: it has its own (#228).
    // only: the agent `@handle /stop` names (#405).
    const t = thread();
    // An agent whose temporary agents work has ended its own turn (#1614): Stop reaches them through it.
    const turnHere = (se) => busy(se) && !(t?.kind !== 'topic' && S().threads[se.sideTurn?.threadId]?.kind === 'topic');
    const go = (se) => (!only || se.id === only.id) && (turnHere(se) || stopsChild(se, Boolean(only), threadId));
    const working = (t?.kind === 'side' || t?.kind === 'topic' ? sessionsAt(threadId) : [...sessionsOf(threadId), ...sideSessionsOf(threadId)]).filter(go);
    if (!working.length) return say(only ? `${only.handle} isn’t working.` : 'Nothing is running here.');
    for (const se of working)
      stopSession(se).then(
        (r) => (r?.ask ? askStop(se, r.ask) : say(`Stopped ${se.handle}.`)),
        (e) => toast({ title: `Couldn’t stop ${se.handle}`, text: e.message, level: 'blocking' }),
      );
  }
  /** An agent’s skills and commands: its session’s, else the latest from another session of its persona. */
  /** @param {any} se @returns {{ list: any[], earlier: boolean }} */
  function agentCommands(se) {
    if (se.commands?.list?.length) return { list: se.commands.list, earlier: false };
    const other = Object.values(S().sessions)
      .filter((x) => x.personaId === se.personaId && x.id !== se.id && x.commands?.list?.length)
      .sort((a, b) => b.commands.at - a.commands.at)[0];
    return other ? { list: other.commands.list, earlier: true } : { list: [], earlier: false };
  }
  /** Everything the / menu offers for the query, in groups: Postbox’s, then each agent’s. */
  function slashOptions() {
    const q = slash?.query ?? '';
    const match = (name) => name.toLowerCase().includes(q);
    /** @type {{ label: string, options: { name: string, desc: string, hint?: string, se?: any, run?: (se?: any, named?: any) => unknown }[] }[]} */
    const groups = [{ label: 'Postbox', options: POSTBOX.filter(([n]) => match(n)).map(([name, desc, run]) => ({ name, desc, run })) }];
    for (const se of sessionsOf(threadId).filter((x) => !x.retiredFork)) {
      const { list, earlier } = agentCommands(se);
      const options = list
        .filter((c) => !POSTBOX_NAMES.has(c.name) && match(c.name))
        .slice(0, 40)
        .map((c) => ({ name: c.name, desc: c.description ?? (c.skill ? 'Skill' : 'Command'), hint: c.argumentHint ?? '', se }));
      if (options.length) groups.push({ label: `${se.handle}’s skills and commands${earlier ? ' · from an earlier session' : ''}`, options });
    }
    return groups.filter((g) => g.options.length);
  }
  const flatOptions = () => slashOptions().flatMap((g) => g.options);
  function updateSlash() {
    const upto = ta.value.slice(0, ta.selectionStart);
    if (!commands || !/^\/[^\s]*$/.test(upto)) {
      if (slash) {
        slash = null;
        paintSlash();
      }
      return;
    }
    const query = upto.slice(1).toLowerCase();
    slash = { query, index: slash?.query === query ? (slash?.index ?? 0) : 0 };
    paintSlash();
  }
  function paintSlash() {
    if (mention) return;
    menuBox.replaceChildren();
    ta.removeAttribute('aria-activedescendant');
    if (!slash) {
      ta.removeAttribute('aria-controls');
      return;
    }
    const groups = slashOptions();
    const n = groups.reduce((a, g) => a + g.options.length, 0);
    if (!n) {
      menuBox.append(h('div.menu.mention-menu.slash-menu', h('div.label', 'No command by that name'), h('p.small.dim', 'Enter sends it as a message.')));
      return;
    }
    slash.index = Math.min(slash.index, n - 1);
    let i = 0;
    const box = h(
      'div.menu.mention-menu.slash-menu',
      { role: 'listbox', id: 'slash-list', 'aria-label': 'Commands' },
      groups.map((g, gi) =>
        h(
          'div',
          { role: 'group', 'aria-labelledby': `slash-g-${gi}` },
          h('div.label', { id: `slash-g-${gi}` }, g.label),
          g.options.map((o) => {
            const k = i++;
            return h(
              'div.mi',
              {
                role: 'option',
                id: `slash-${k}`,
                'aria-selected': String(k === slash?.index),
                class: k === slash?.index ? 'active' : '',
                onmousedown: (e) => {
                  e.preventDefault();
                  pickSlash(o);
                },
              },
              h('span.grow', h('span.mono', `/${o.name}`), o.hint ? h('span.dim.mono', ` ${o.hint}`) : null, h('span.d', o.desc)),
              k === slash?.index ? h('span.k', 'Enter') : null,
            );
          }),
        ),
      ),
    );
    menuBox.append(box);
    ta.setAttribute('aria-controls', 'slash-list');
    ta.setAttribute('aria-activedescendant', `slash-${slash.index}`);
    document.getElementById(`slash-${slash.index}`)?.scrollIntoView({ block: 'nearest' });
  }
  function pickSlash(o) {
    slash = null;
    paintSlash();
    if (o.run) {
      clear();
      ta.focus();
      o.run();
      return;
    }
    // An agent’s skill or command: fill /name, show its hint, and send it as that agent’s turn.
    slashTarget = { sessionId: o.se.id, handle: o.se.handle, name: o.name, argumentHint: o.hint };
    ta.value = `/${o.name} `;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    save();
    autosize();
    paint();
  }
  /** Runs a skill or command as an agent’s turn: the line is the whole prompt. */
  async function runAgentCommand(se, line) {
    try {
      await ask(`/api/threads/${threadId}/agent-command`, { sessionId: se.id, text: line });
      return true;
    } catch (e) {
      toast({ title: `${se.handle} couldn’t run ${line.split(/\s/)[0]}`, text: e.message, level: 'blocking' });
      return false;
    }
  }
  /**
   * What a line starting with / or ! does when sent, or null to send it as a message. `server`: it goes to the server,
   * so it leaves the composer with the press (submit); Postbox’s own, and a refused one, act here and now.
   * @returns {{ run: () => Promise<boolean>, server: boolean } | null}
   */
  function commandFor(text) {
    if (!commands) return null;
    if (text.startsWith('!'))
      return {
        server: true,
        run: async () => {
          try {
            await ask(`/api/threads/${threadId}/shell`, { command: text.slice(1).trim() });
            return true;
          } catch (e) {
            toast({ title: 'The command didn’t run', text: e.message, level: 'blocking' });
            return false;
          }
        },
      };
    const r = resolved(text);
    if (!r || 'missing' in r) return null;
    // Postbox’s own command typed with an argument it can’t go without: nothing is sent, as the hint says (#546).
    if ('refused' in r) return { server: false, run: refusal(r, threadId) };
    if (r.own)
      return {
        server: false,
        run: async () => {
          POSTBOX.find(([n]) => n === r.name)?.[2](r.se ?? undefined, r.named);
          return true;
        },
      };
    return { server: true, run: () => runAgentCommand(r.se, r.line) };
  }
  /** Which command a line runs and for whom, with `@handle /name` aimed at that agent (#405). */
  const resolved = (text) =>
    resolveCommand(text, {
      members: sessionsOf(threadId),
      reply: target(),
      pick: (name) => (slashTarget?.name === name ? sessionsOf(threadId).find((x) => x.id === slashTarget?.sessionId) : null),
      own: [...POSTBOX_NAMES],
      views: POSTBOX_VIEWS,
      has: (se, name) => agentCommands(se).list.some((c) => c.name === name),
      files: attachments.length > 0,
    });

  /**
   * Sends the draft. It leaves the composer with the press, not with the server’s answer, and shows as being sent
   * (outbox.mjs): a second Enter while the answer is slow finds nothing to send, where it posted the message again
   * (#2102). What doesn’t go comes back (draft-back.mjs).
   */
  function submit(sendNow = false) {
    const text = ta.value.trim();
    if (!text && !attachments.length) return;
    const command = !attachments.length || /** @type {{ refused?: true } | null} */ (resolved(text))?.refused ? commandFor(text) : null;
    if (command && !command.server) {
      void command.run().then((done) => done && clear());
      return;
    }
    if (command) {
      const picked = slashTarget;
      clear();
      void handOff(threadId, text, command.run).then((went) => {
        if (went) return;
        putBack(threadId, text);
        slashTarget = picked;
        paint();
      });
      return;
    }
    const files = attachments.map(sentAttachment);
    draft.clear();
    clear();
    void sendMessage(threadId, text, files, { sendNow });
  }

  // @-mention autocomplete, and # for a side or topic thread of this conversation (#121)
  function updateMention() {
    const upto = ta.value.slice(0, ta.selectionStart);
    const m = upto.match(/(^|[\s(])([@#])([^\s@#()]*)$/);
    if (!m || (m[2] === '@' && !/^[A-Za-z0-9_-]*$/.test(m[3])) || (m[2] === '#' && !threadsHere().length)) {
      mention = null;
      paintMention();
      return;
    }
    const query = m[3].toLowerCase();
    mention = {
      kind: m[2],
      start: upto.length - m[3].length - 1,
      query,
      index: mention?.query === query && mention?.kind === m[2] ? (mention?.index ?? 0) : 0,
    };
    paintMention();
  }
  /** The conversation’s side and topic threads, newest first, other than this one. */
  function threadsHere() {
    const t = thread();
    const conv = t?.kind === 'side' || t?.kind === 'topic' ? t.parentId : threadId;
    return Object.values(S().threads)
      .filter((x) => x.parentId === conv && (x.kind === 'side' || x.kind === 'topic') && x.id !== threadId)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  }
  function candidates() {
    if (!mention) return [];
    const { query } = mention;
    if (mention.kind === '#')
      return threadsHere()
        .filter((x) => x.title.toLowerCase().includes(query))
        .slice(0, 6)
        .map((x) => ({ thread: x }));
    return agentsFor(threadId, mention.query);
  }
  function paintMention() {
    menuBox.replaceChildren();
    ta.removeAttribute('aria-activedescendant');
    if (!mention) {
      ta.removeAttribute('aria-controls');
      return;
    }
    const list = candidates();
    if (!list.length) return;
    mention.index = Math.min(mention.index, list.length - 1);
    const box = mention.kind === '#' ? threadMenu(list, mention, pick) : agentMenu(list, mention, pick);
    menuBox.append(box);
    // A textarea can’t be a combobox; the active option is announced through aria-activedescendant.
    ta.setAttribute('aria-controls', 'mention-list');
    ta.setAttribute('aria-activedescendant', `mention-${mention.index}`);
  }
  function pick(c) {
    if (c.thread) insertText(`[${c.thread.title.replace(/[[\]]/g, '')}](${threadLink(c.thread.id)})`);
    else insertText(`@${c.p.handle}`);
  }
  // “Did you mean @critic?” (#134): the @ goes before the name the draft opens with, and the caret stays where it was.
  function addAt() {
    const at = ta.selectionStart + (ta.selectionStart >= (/^\s*/.exec(ta.value)?.[0].length ?? 0) ? 1 : 0);
    ta.value = ta.value.replace(/^(\s*)/, '$1@');
    ta.focus();
    ta.setSelectionRange(at, at);
    save();
    paint();
  }
  function insertText(text) {
    if (!mention) return;
    const before = ta.value.slice(0, mention.start);
    const after = ta.value.slice(ta.selectionStart);
    ta.value = `${before}${text} ${after}`;
    const pos = before.length + text.length + 1;
    ta.setSelectionRange(pos, pos);
    mention = null;
    paintMention();
    save();
    ta.focus();
  }

  ta.addEventListener('input', () => {
    autosize();
    save();
    updateMention();
    updateSlash();
    // The hint line follows what the line will do: a picked skill, a ! command, or a message, and whom it reaches.
    if (slashTarget && !ta.value.startsWith(`/${slashTarget.name}`)) slashTarget = null;
    const to = hint.dataset.to !== toSig();
    // From the first character that isn’t a space, as hintMode and submit read the line (#546).
    if (to || ta.value.trimStart().startsWith('!') || hint.dataset.mode || (commands && /^(@\S+\s+)?\//.test(ta.value.trimStart()))) paint();
    // Said once, when it appears, since the hint isn’t read as you type.
    if (to && hint.querySelector('.did-you-mean')) say(`${hint.querySelector('.did-you-mean').textContent} Its button follows the message box.`);
  });
  ta.addEventListener('click', () => {
    updateMention();
    updateSlash();
  });
  ta.addEventListener('blur', () =>
    setTimeout(() => {
      // The menus stay when focus came straight back (the window lost it and got it back).
      if (document.activeElement === ta) return;
      mention = null;
      paintMention();
      if (slash) {
        slash = null;
        paintSlash();
      }
    }, 120),
  );
  ta.addEventListener('keydown', (e) => {
    if (slash && !mention) {
      const n = flatOptions().length;
      if (n && e.key === 'ArrowDown') {
        e.preventDefault();
        slash.index = (slash.index + 1) % n;
        paintSlash();
        return;
      }
      if (n && e.key === 'ArrowUp') {
        e.preventDefault();
        slash.index = (slash.index - 1 + n) % n;
        paintSlash();
        return;
      }
      if (n && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
        e.preventDefault();
        pickSlash(flatOptions()[slash.index]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        slash = null;
        paintSlash();
        return;
      }
    }
    if (mention && candidates().length) {
      const n = candidates().length;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        mention.index = (mention.index + 1) % n;
        paintMention();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        mention.index = (mention.index - 1 + n) % n;
        paintMention();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(candidates()[mention.index]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        mention = null;
        paintMention();
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void submit();
    }
  });
  // After the menus’ keys above, which take Up and Down first.
  recallSent(ta, threadId, () => {
    autosize();
    paint();
  });
  ta.addEventListener('paste', async (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (files.length) {
      e.preventDefault();
      void addFiles(files.map((f, i) => (f.name ? f : new File([f], `Pasted image ${i + 1}.png`, { type: f.type }))));
    } else if (text.length > 2000) {
      e.preventDefault();
      void addFiles([new File([text], 'Pasted text.txt', { type: 'text/plain' })]);
      say('Long pasted text was attached as a file.');
    }
  });

  const quota = commands ? quotaLine(threadId, () => openSettings('connect')) : null;
  const el = h(
    'div.composer',
    { dataset: { draft: key } },
    h('div.col', status, asks, queue, menuBox, att, h('div.composer-box', plus, ta, action), hint, quota, file),
  );

  // Drop files: the main composer takes drops anywhere in the window. A side or topic composer takes drops on
  // its own panel (see dropZone below), and stops them there so the main composer doesn’t take them too.
  const onDrop = (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    if (side) e.stopPropagation();
    void addFiles([...e.dataTransfer.files]);
  };
  const onDragOver = (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    if (side) e.stopPropagation();
  };
  /** @type {EventTarget} */
  let zone = side ? el : window;
  const listen = () => {
    zone.addEventListener('drop', onDrop);
    zone.addEventListener('dragover', onDragOver);
  };
  const unlisten = () => {
    zone.removeEventListener('drop', onDrop);
    zone.removeEventListener('dragover', onDragOver);
  };
  listen();

  function paint() {
    const t = thread();
    if (!t) return;
    const b = still(action) ? null : busyOne(); // Send stays Send under the pointer that pressed it (press-still.mjs)
    action.replaceChildren();
    action.className = b ? 'btn stop' : 'btn send';
    action.textContent = b ? 'Stop' : 'Send';
    action.onclick = b
      ? () =>
          stopSession(b)
            .then((r) => (r?.ask ? askStop(b, r.ask) : say(`Stopped ${b.handle}.`)))
            .catch((e) => toast({ title: 'Couldn’t stop', text: e.message }))
      : pressing(action, paint, submit, () => ta.value.trim() || attachments.length);
    action.setAttribute('aria-label', b ? `Stop ${b.handle}’s reply` : 'Send');
    const note = describeStop(action, b, threadId);
    const last = S().sessions[t.lastSpeaker];
    const members = sessionsOf(threadId).filter((x) => !x.retiredFork);
    paintPlaceholder(members, last);
    paintOfflineQueue(
      queue,
      [...sending, ...outbox].filter((x) => x.threadId === threadId),
      { wait: outboxWait(), sendNow: pressSendNow, input: ta },
    );
    // An ask about a turn that has since ended goes with it.
    for (const id of [...asked.keys()]) if (!busy(S().sessions[id])) asked.delete(id);
    syncList(
      asks,
      sessionsOf(threadId).filter((se) => busy(se) && (se.stopAsk || asked.has(se.id))),
      (se) => se.id,
      (se) => stopAskRow(se),
    );
    const offline = client.connection !== 'open';
    fill(
      status,
      client.connection === 'reconnecting'
        ? h(
            'div.sys',
            { style: { marginBottom: '6px' } },
            h(
              'span.pill',
              { role: 'status', style: { borderColor: 'var(--accent)' } },
              h('span.g.g-running', { 'aria-hidden': 'true' }),
              h('b', 'Reconnecting…'),
              ` attempt ${client.attempts} · nothing is lost; replies pick up where they stopped`,
            ),
          )
        : stopNoteEl(note, threadId),
    );
    // What Enter will do with a / or ! line (#67).
    const line = ta.value.trimStart();
    const mode = hintMode(line, { offline, commands, slashTarget, resolved });
    if (mode) hint.dataset.mode = mode;
    else delete hint.dataset.mode;
    hint.dataset.to = toSig();
    // A repaint while you’re on “Did you mean” keeps you there (#134).
    const onFix = !!document.activeElement?.closest('.did-you-mean') && hint.contains(document.activeElement);
    fill(hint, hintFor(mode, { line, offline, room: topic || side || members.length > 1 }));
    // The row is one line, clipped with an ellipsis: the whole of it is there for a pointer too, its parts kept apart (#1437).
    const whole = [...hint.children]
      .map((c) => c.textContent)
      .filter(Boolean)
      .join(' · ');
    if (whole) hint.title = whole;
    else hint.removeAttribute('title');
    if (onFix) hint.querySelector('.did-you-mean')?.focus();
  }
  /** The placeholder, set only when it changes, so a repaint or a resize that keeps it costs no layout (#1155). */
  function paintPlaceholder(members = sessionsOf(threadId).filter((x) => !x.retiredFork), last = S().sessions[thread()?.lastSpeaker]) {
    const text = suggested(ta, threadId, { side, topic, fits: space.fits }) ?? placeholderFor({ topic, side, members, last, fits: space.fits });
    if (ta.placeholder !== text) ta.placeholder = text;
  }
  /**
   * The one line under the input: what Enter will do with a / or ! line, offline, and once you type, whom the draft
   * reaches and the @ a name may lack (#134). Empty otherwise: the help that doesn’t change is in the placeholder (#1437).
   */
  function hintFor(mode, { line, offline, room }) {
    if (mode === 'shell') {
      const folder = commandFolder();
      const here = notOnHost(target());
      const own = isMock(target()) ? null : target();
      if (folder) return runsIn(folder, here);
      return h('span', workspaceLine(own, here), 'The agents read it and its output on their next turn.');
    }
    if (mode === 'no-shell')
      return h(
        'span',
        h('b', '! runs commands only in the conversation’s own composer.'),
        ` Here, this goes to ${topic ? 'the agent' : 'the agents'} as a message. To run it, send it from the conversation.`,
      );
    if (mode === 'skill' && slashTarget) return commandHint({ name: slashTarget.name, hint: slashTarget.argumentHint, named: slashTarget }, threadId);
    if (mode === 'command') return commandHint(resolved(line), threadId);
    if (offline) return h('span', 'You’re offline. Messages you send now go out when the connection is back.');
    const draft = !!ta.value.trim();
    // A topic thread’s note, which a conversation’s placeholder holds, while there’s no draft.
    const note = topic && !draft ? h('span', 'Replies stay here · @ brings in another agent') : null;
    return [addressLine(threadId, ta.value, { room: room && draft, addAt }), note];
  }
  /**
   * Where `!` runs, as far as the page knows: the folder of the agent that replies here, else the project’s. A Claude
   * Code agent with neither works in a workspace of its own, which the server finds (its adapter’s folderFor).
   */
  function commandFolder() {
    const se = target();
    const p = se ? S().personas[se.personaId] : null;
    // An agent on a host works in a folder there, so ! runs in the project’s folder here (server/shell-runs.mjs, commandFolder).
    if (hostOf(se)) return S().projects[thread()?.projectId]?.folder || null;
    return p?.folder || S().projects[thread()?.projectId]?.folder || null;
  }
  /** The later of the session’s question and the one this page’s Stop got back, by when each was asked. */
  const newerAsk = (shared, own) => (shared && (!own || shared.at > own.at) ? shared : own);
  /** Stop found background jobs running: the ask shows above the composer, and its first choice takes focus. */
  function askStop(se, ask) {
    asked.set(se.id, ask);
    paint();
    asks.querySelector(`[data-key="${se.id}"] button`)?.focus();
  }
  /**
   * “@developer has 1 background job running. Stop it too?” A choice you make there and then, so it’s a quiet row, not
   * a card: Stop it too, Keep running (the agent stops, its jobs run on), or Escape and the agent carries on.
   */
  function stopAskRow(se) {
    const ask = se.stopAsk ?? asked.get(se.id);
    const one = (ask?.jobs ?? 1) === 1;
    const done = () => {
      asked.delete(se.id);
      paint();
      (action.isConnected ? action : ta).focus();
    };
    const choose = (jobs) => {
      // The question asked last, read now: the row stays while the agent is busy, and a later Stop, on this page or
      // another, may have asked about a newer turn since it was built (#2846). This page’s own Stop wins unless the
      // session’s copy is newer, since that copy’s event may still be on its way.
      const now = newerAsk(S().sessions[se.id]?.stopAsk, asked.get(se.id)) ?? ask;
      asked.delete(se.id);
      stopSession(se, jobs, now?.turnId ?? null, false, now?.idleAfter ?? null)
        .then((r) => say(stoppedSaid(se, r, jobs, (now?.jobs ?? 1) === 1)))
        .catch((e) => toast({ title: `Couldn’t stop ${se.handle}`, text: e.message, level: 'blocking' }))
        .finally(done);
    };
    const dismiss = () => {
      api(`/api/sessions/${se.id}/stop-ask`, undefined, 'DELETE').catch(() => {});
      done();
    };
    return h(
      'div.queued.stop-ask',
      {
        role: 'group',
        'aria-label': `Stop ${se.handle}`,
        onkeydown: (e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          dismiss();
        },
      },
      h('span.q-text', ask?.text ?? `${se.handle} has background jobs running. Stop them too?`),
      h('button.btn.sm.send', { type: 'button', onclick: () => choose('stop') }, one ? 'Stop it too' : 'Stop them too'),
      h('button.btn.sm', { type: 'button', onclick: () => choose('keep') }, 'Keep running'),
      h('button.btn.sm.ghost', { type: 'button', 'aria-label': `Don’t stop ${se.handle}`, onclick: dismiss }, icon('x', 'i-sm')),
    );
  }
  const space = placeholderRoom(ta, () => paintPlaceholder());
  paint();
  paintAtt();
  autosize();
  const off = client.on((ch) => {
    // settings: the suggestion setting takes or gives back the placeholder at once (#2604).
    if (['thread', 'session', 'connection', 'outbox', 'load', 'persona', 'host', 'settings'].includes(ch.type)) paint();
    // What didn’t go comes back ahead of what was typed since (draft-back.mjs).
    if (ch.type !== 'draft' || ch.data.threadId !== threadId) return;
    ch.data.taken = true;
    ta.value = ahead(ch.data.text, ta.value);
    save();
    autosize();
    paint();
  });
  const unwatch = draft.watch(paintAtt);
  return {
    el,
    focus: () => ta.focus(),
    /** A side or topic composer: take drops on this element (its whole panel) instead of on the composer alone. */
    dropZone(target) {
      if (!side) return;
      unlisten();
      zone = target;
      listen();
    },
    destroy() {
      off();
      unwatch();
      unlisten();
      space.stop();
      releaseQuotaLine(quota);
    },
  };
}
