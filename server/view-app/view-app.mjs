// view_app { appId }: a picture of an agent’s app, as the person first sees it (#95; designs/architecture/view-app.md, “Agents
// see their app”). Postbox renders the app inline in its own page, in a pinned headless browser the person agreed to
// download (consent.mjs), at the size of the person’s Postbox window, or 1000 × 680 with no tab open. The picture goes
// to the agent as an image when its backend takes one, and is saved in its folder either way.

import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { REVIEW_PICTURES } from '../../shared/limits.mjs';
import { REGION, regionError, regionText } from '../../shared/review-regions.mjs';
import { appCheckText } from '../app-check-status.mjs';
import { failedWith } from '../error-words.mjs';
import { AppBrowser, clipWindow, DEFAULT_WINDOW } from './browser.mjs';
import { answerIn, askToSee, settleDownloads, waitForDownload } from './consent.mjs';
import { attachViewApp, viewOf } from './view-of.mjs';

/** The widths and heights a reported window may have; anything outside is ignored. */
const WINDOW = Object.freeze({ min: 320, max: 4000 });
/** How long a tab’s report of its window counts: a tab reports each time it shows a conversation. */
const WINDOW_FRESH_MS = 30 * 60 * 1000;

export class ViewApp {
  /** @param {{ dataDir: string, origin: () => string, browser?: AppBrowser }} opts  origin: read after Postbox listens, for its port */
  constructor({ dataDir, origin, browser }) {
    this.dir = join(dataDir, 'browsers');
    this.origin = origin;
    this.browser = browser ?? new AppBrowser({ dir: this.dir });
    /** @type {{ width: number, height: number, column: number|null, theme: 'light'|'dark', at: number }|null} */
    this.window = null;
  }

  /**
   * The person’s window, from their open Postbox tab’s report of the conversation it shows (server/index.mjs, the
   * view route), with how wide the conversation is there beside the rail and any pane. Bounded where it enters; a
   * report that isn’t a window is ignored, and a column that doesn’t fit in it is left to the page’s own layout.
   * @param {unknown} body
   */
  noteWindow(body) {
    const b = /** @type {any} */ (body ?? {});
    const w = Math.round(Number(b.width));
    const h = Math.round(Number(b.height));
    if (!(w >= WINDOW.min && w <= WINDOW.max && h >= WINDOW.min && h <= WINDOW.max)) return;
    const c = Math.round(Number(b.column));
    const column = c >= WINDOW.min / 2 && c <= w ? c : null;
    this.window = { width: w, height: h, column, theme: b.theme === 'dark' ? 'dark' : 'light', at: Date.now() };
  }

  /** The window a capture uses now. */
  windowNow() {
    const w = this.window;
    if (w && Date.now() - w.at < WINDOW_FRESH_MS) return w;
    // No tab: the page lays the conversation out beside the rail, as a person opening it would see it.
    return { ...DEFAULT_WINDOW, column: null, theme: /** @type {'light'} */ ('light') };
  }

  close() {
    return this.browser.close();
  }
}

/**
 * view_app for a Postbox that’s starting (server/index.mjs): its state beside the runtime, and a card a killed Postbox
 * left downloading says so. @param {any} rt @param {{ dataDir: string, origin: () => string }} opts
 */
export function startViewApp(rt, opts) {
  attachViewApp(rt, new ViewApp(opts));
  settleDownloads(rt);
}

/**
 * Validates an optional region passed to view_app (#856), defaulting version to the app’s current one when omitted.
 * @param {unknown} raw @param {number} currentVersion
 * @returns {{ ok: true, region: { x: number, y: number, w: number, h: number, width: number, height: number, version: number } | null } | { ok: false, message: string }}
 */
function parseRegion(raw, currentVersion) {
  if (raw === undefined || raw === null) return { ok: true, region: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'region must be { x, y, w, h, width, height } in px of the review frame.' };
  const r = /** @type {{ x: number, y: number, w: number, h: number, width: number, height: number, version: number }} */ ({
    .../** @type {Record<string, any>} */ (raw),
    version: /** @type {any} */ (raw).version ?? currentVersion,
  });
  /** @type {string[]} */
  const errs = [];
  REGION(r, 'region', errs);
  if (errs.length) return { ok: false, message: `Invalid region: ${errs.join('; ')}` };
  const err = regionError({ anchor: 'region 1', region: r });
  if (err) return { ok: false, message: `Invalid region: ${err}` };
  return { ok: true, region: r };
}

/** Summarizes a view_app capture for the agent, naming the region and actual clipped y slice when clipped (#856). */
function captureMessage(id, app, win, region, slice, saved) {
  const where = saved ? ` Saved as ${saved}.` : '';
  if (!region)
    return `${id} v${app.current} as the person first sees it, inline in the conversation, in a ${win.width} × ${win.height} window, ${win.theme} theme.${where}`;
  const vNote = region.version !== app.current ? ` Note: the region was marked on v${region.version}; this capture shows v${app.current}.` : '';
  const shown = slice ?? clipWindow(region, region.height, win.height);
  const part = shown.height < shown.total ? `, showing y ${shown.top}–${shown.top + shown.height} of ${shown.total} px` : '';
  return `${id} v${app.current}, with the marked region (${regionText(region)}) outlined at its ${region.width} px review width${part}, ${win.theme} theme.${vNote}${where}`;
}

/**
 * The tool, for the session it acts for. Refuses an app outside the agent’s conversation, asks the person before the
 * first download, and says plainly when it can’t show anything.
 * @param {any} rt @param {string} sessionId @param {{ appId?: unknown, region?: unknown }} args
 * @param {{ threadId: () => string, endSegment: () => void, images: boolean, files?: boolean, blind?: boolean }} ctx  files: it opens the saved file instead (scriptsTools); images: its agent sees a tool’s, on a
 *   host through its daemon and shim too; blind: an agent on a host whose backend sees none, whatever its host carries
 */
export async function viewApp(rt, sessionId, { appId, region: rawRegion } = {}, ctx) {
  const se = rt.session(sessionId);
  const id = String(appId ?? '').slice(0, 80);
  const app = rt.s.apps[id];
  if (!app || conversationOf(rt, app.threadId) !== conversationOf(rt, se.threadId))
    return { ok: false, message: `There’s no app “${id}” in your conversation. Use the appId show_app returned.` };
  const parsed = parseRegion(rawRegion, app.current);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  if (!rt.personas.forSession(se)?.remote?.hostId) return picture(rt, sessionId, app, parsed.region, ctx);
  if (!ctx.images) return onHost(app, ctx.blind ? BLIND : NO_ROUTE);
  const r = await picture(rt, sessionId, app, parsed.region, ctx, { onHost: true });
  if (r.ok === false) return onHost(app, r.message);
  return tooLarge(r.image) ? onHost(app, 'The picture of this app is larger than a tool’s answer carries to another computer.') : r;
}

/** Why an agent on a host gets no picture: its backend, or its connection for this call. */
const BLIND = 'view_app can’t show you a picture: your backend doesn’t see images in a tool’s answer.';
const NO_ROUTE = 'view_app can’t send you a picture: Postbox on your host didn’t say it takes pictures in a tool’s answer for this call.';

/** Whether a picture is past what a reply to a host carries (shared/remote-protocol-parts.mjs, checkImages). @param {{ data: string } | null | undefined} image */
const tooLarge = (image) => Boolean(image && Buffer.byteLength(image.data, 'base64') > REVIEW_PICTURES.bytes);

/**
 * The app’s picture, once the person has allowed the browser that takes it, or why there’s none. Saved in the agent’s
 * folder, but for an agent on a host, whose folder isn’t on this computer.
 * @param {any} rt @param {string} sessionId @param {any} app @param {any} region
 * @param {{ threadId: () => string, endSegment: () => void, images: boolean, files?: boolean }} ctx @param {{ onHost?: boolean }} [o]
 */
async function picture(rt, sessionId, app, region, ctx, { onHost: away = false } = {}) {
  const { id } = app;
  const view = viewOf(rt);
  const status = view.browser.status();
  if (status === 'no-package')
    return {
      ok: false,
      message: 'Postbox can’t render apps here: playwright-core, its optional browser package, isn’t installed. Ask the person how it looks.',
    };
  const answer = answerIn(view.dir);
  if (answer === 'declined')
    return {
      ok: false,
      message: 'The person chose not to download the browser that renders apps for now, so view_app can’t show you this one. Ask them how it looks.',
    };
  if (answer === 'unasked' || status === 'missing') {
    if (answer === 'allowed' && view.browser.installing) return waitForDownload(rt, sessionId, ctx.threadId());
    return askToSee(rt, sessionId, ctx.threadId(), ctx.endSegment);
  }
  const item = rt.store.items(app.threadId).find((x) => x.block?.id === id);
  if (!item) return { ok: false, message: `${id} isn’t in its thread any more, so there’s nothing to render.` };
  const win = view.windowNow();
  let png;
  /** @type {{ top: number, height: number, total: number } | null} */
  let slice = null;
  try {
    png = await view.browser.capture({
      origin: view.origin(),
      threadId: app.threadId,
      itemId: item.id,
      ...win,
      region,
      onSlice: (s) => {
        slice = s;
      },
    });
  } catch (e) {
    // The browser’s own text can quote its whole command line: Postbox’s words go to the agent, and the log keeps it (#732).
    const own = /** @type {any} */ (e)?.userMessage;
    if (!own) console.error(`view_app couldn’t render ${id}: ${/** @type {any} */ (e)?.message ?? e}`);
    return {
      ok: false,
      message: `Postbox couldn’t render ${id}: ${own ?? 'its browser failed, and the server’s log has why.'} The pre-display check still stands.`,
    };
  }
  const name = region ? `${id}-v${app.current}-region-${region.x}-${region.y}.png` : `${id}-v${app.current}.png`;
  /** Why the picture wasn’t saved in the agent’s folder, by its code: Node’s message names the folder’s place (#732). */
  let unsaved = '';
  const saved = away
    ? null
    : await save(rt, sessionId, name, png).catch((e) => {
        console.error(`view_app couldn’t save ${name}: ${e?.message ?? e}`);
        unsaved = ` ${failedWith('Postbox couldn’t save it in your folder', e, 'Check that you can write to .postbox/view there, then call view_app again.')}`;
        return null;
      });
  return {
    ok: true,
    message: `${captureMessage(id, app, win, region, slice, saved)}${unsaved}${saved && ctx.files ? ' Open that file with view_image to see it.' : ''}`,
    // With no folder to save it in, an agent that opens files still gets the image.
    image: ctx.images || (ctx.files && !saved) ? { data: png.toString('base64'), mimeType: 'image/png' } : null,
  };
}

/**
 * What an agent on a host gets when no picture comes: why, then what Postbox knows without one, the current version and
 * its browser check, and the call that reads the code, so a reviewer there judges the app itself rather than its
 * author’s summary or the person’s word (#417). @param {any} app @param {string} why
 */
function onHost(app, why) {
  return {
    ok: false,
    message: `${why} What Postbox knows of ${app.id} without one:\n${appCheckText(app)}\n\nread_message { id: "${app.id}" } gives its code, and read_message { id: "${app.id}", version } an earlier version’s.`,
  };
}

/** A conversation’s id, for a thread in it: its own, or its parent’s for a side or topic thread. */
function conversationOf(rt, threadId) {
  const t = rt.s.threads[threadId];
  return t?.parentId && rt.s.threads[t.parentId] ? t.parentId : threadId;
}

/**
 * Saves the picture in the agent’s own folder, under .postbox/view, written atomically. The folder ignores itself in
 * git, so a picture isn’t committed with the person’s work. Returns its path, or null when the agent has no folder, so
 * the image alone goes back. @param {any} rt @param {string} sessionId @param {string} name
 * @param {Buffer} png
 */
async function save(rt, sessionId, name, png) {
  const [folder] = await rt.assets.agentFolders(sessionId);
  if (!folder) return null;
  const dir = join(folder, '.postbox', 'view');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, '.gitignore'), '# view_app’s pictures (Postbox): not part of the project.\n*\n', { flag: 'wx' }).catch((e) => {
    if (e.code !== 'EEXIST') throw e;
  });
  const file = join(dir, name);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, png);
  await rename(tmp, file);
  return file;
}
