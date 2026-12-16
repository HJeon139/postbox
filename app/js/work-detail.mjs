// Full-screen Work keeps the windows it has shown. A continuation is fetched only when its
// control is used, or when a scroll reaches that control.
import { client } from './client.mjs';
import { h, plural } from './dom.mjs';
import { workCache } from './work-cache.mjs';
import { workChangesGit } from './work-git.mjs';

const STEP = 50;
// Lists drawn newest first, whose new rows arrive at the top. The rest arrive at the bottom.
const NEWEST_FIRST_KEYS = new Set(['files', 'remote']);
// A live refresh waits for a quiet spell, but never longer than this while events keep coming.
const QUIET_MS = 800;
const MOST_WAIT_MS = 2000;
const RETRY_DELAY = [500, 1000, 2000, 4000];
const rowId = (row) => row.changeId ?? row.id;

export function detailWork(convId, { turnId, at, repaint }) {
  const view = new WorkDetail(convId, turnId, at, repaint);
  view.reset(null);
  return view;
}

class WorkDetail {
  /** @type {any} */
  answer = null;
  error = false;
  pending = new Set();
  controls = new Map();
  handle = null;
  revision = 0;
  /** @type {ReturnType<typeof setTimeout> | number} */
  timer = 0;
  waitingSince = 0;
  gitDirty = false;
  heard = new Set();
  /** @type {{ cachedGit: boolean } | null} */
  refresh = null;
  failures = new Map();

  constructor(convId, turnId, at, repaint) {
    this.convId = convId;
    this.turnId = turnId;
    this.at = at;
    this.repaint = repaint;
  }

  reset(handle, cachedGit = false) {
    this.revision++;
    this.cache?.readers.delete(this);
    this.cache = workCache(client.state, this.convId);
    this.cache.readers.add(this);
    clearTimeout(this.timer);
    this.waitingSince = 0;
    this.refresh = null;
    this.gitDirty = false;
    this.heard.clear();
    this.pending.clear();
    this.clearRetries();
    this.answer = null;
    this.handle = handle;
    void this.read({ cachedGit });
  }

  stop() {
    this.revision++;
    this.cache.readers.delete(this);
    clearTimeout(this.timer);
    this.clearRetries();
  }

  clearRetries() {
    for (const failure of this.failures.values()) clearTimeout(failure.timer);
    this.failures.clear();
    this.error = false;
  }

  failed(key, options) {
    const attempt = (this.failures.get(key)?.attempt ?? -1) + 1;
    const delay = RETRY_DELAY[attempt];
    const timer = delay ? setTimeout(() => void this.read(options), delay) : 0;
    this.failures.set(key, { attempt, timer, options });
    this.error = !key || this.error;
    this.repaint();
  }

  changed(change) {
    if (change.type === 'load' || (change.type === 'turn.archive' && change.data.convId === this.convId)) {
      this.reset(this.handle);
      return true;
    }
    if (change.type === 'connection' && client.connection === 'open') {
      for (const failure of this.failures.values()) void this.read(failure.options);
    }
    if (change.data?.convId !== this.convId || !['work.add', 'work.patch'].includes(change.type)) return false;
    const gitChanged = workChangesGit(change, this.convId);
    this.gitDirty ||= gitChanged;
    if (change.type === 'work.patch') {
      for (const events of this.heard) events.push({ seq: client.seq, data: change.data });
      if (this.answer) this.patch(this.answer, change.data);
      if (!gitChanged && change.data.prior?.kind === 'command') return true;
    }
    clearTimeout(this.timer);
    this.waitingSince ||= Date.now();
    const wait = Math.max(0, Math.min(QUIET_MS, this.waitingSince + MOST_WAIT_MS - Date.now()));
    this.timer = setTimeout(() => {
      this.waitingSince = 0;
      const cachedGit = !this.gitDirty;
      this.gitDirty = false;
      if (!this.pending.has('')) void this.read({ cachedGit });
      else this.refresh = { cachedGit: (this.refresh?.cachedGit ?? true) && cachedGit };
    }, wait);
    return true;
  }

  patch(answer, { id, patch, prior }) {
    if (prior?.kind === 'command' && Object.hasOwn(patch, 'state')) {
      const turn = answer.pages.idle?.rows.find((row) => row.id === prior.turnId);
      if (turn) turn.idleCounts.failed += Number(patch.state === 'failed') - Number(prior.state === 'failed');
    }
    for (const [key, page] of Object.entries(answer.pages)) {
      if (key === 'idle' || key === 'remote' || (this.turnId && key === 'files')) continue;
      const row = page.rows.find((entry) => entry.id === id);
      if (row) Object.assign(row, patch);
    }
  }

  /** @param {{ key?: string, side?: string, cursor?: string, elId?: (row: any) => string, focus?: boolean, cachedGit?: boolean }} [options] */
  async read({ key = '', side, cursor, elId, focus = false, cachedGit = true } = {}) {
    if (this.pending.has(key)) return;
    const revision = this.revision;
    this.pending.add(key);
    clearTimeout(this.failures.get(key)?.timer);
    const events = [];
    this.heard.add(events);
    const q = new URLSearchParams({ detail: key });
    if (this.at) q.set('at', this.at);
    if (this.turnId) q.set('turn', this.turnId);
    if (this.handle) q.set('handle', this.handle);
    if (side) q.set(side, /** @type {string} */ (cursor));
    if (!key) this.spans(q);
    if (cachedGit) q.set('cachedGit', '');
    try {
      const res = await fetch(`/api/threads/${encodeURIComponent(this.convId)}/work?${q}`, { cache: 'no-store' });
      // A row the person had drawn is gone: open the lists again at their default pages.
      if (res.status === 409 && !key && this.revision === revision) return this.reset(this.handle);
      if (!res.ok) throw new Error('Work couldn’t load.');
      const answer = await res.json();
      if (this.revision !== revision || answer.epoch !== client.epoch) return;
      for (const event of events) if (event.seq > answer.seq) this.patch(answer, event.data);
      this.failures.delete(key);
      if (!key) this.error = false;
      if (key) this.extend(key, side, answer.pages[key]);
      else this.answer = answer;
      this.repaint();
      if (focus && answer.pages[key].rows.length) document.getElementById(/** @type {(row: any) => string} */ (elId)(answer.pages[key].rows[0]))?.focus();
    } catch {
      if (this.revision === revision) this.failed(key, { key, side, cursor, elId, focus, cachedGit });
    } finally {
      this.heard.delete(events);
      if (this.revision === revision) {
        this.pending.delete(key);
        if (!key && this.refresh) {
          const next = this.refresh;
          this.refresh = null;
          void this.read(next);
        }
      }
    }
  }

  // A refresh asks for each list the person scrolled through by the span they loaded, so the server
  // answers those rows with what changed in them, and with what arrived where they meet the end new
  // rows join. A list shorter than a page is the whole list, and is read as it opens.
  spans(q) {
    for (const [key, page] of Object.entries(/** @type {Record<string, any>} */ (this.answer?.pages ?? {}))) {
      if (page.rows.length < STEP) continue;
      q.set(`first.${key}`, rowId(page.rows[0]));
      q.set(`last.${key}`, rowId(page.rows.at(-1)));
      const atEnd = NEWEST_FIRST_KEYS.has(key) ? page.start === 0 : page.start + page.rows.length >= page.total;
      if (atEnd) q.set(`tail.${key}`, '');
    }
  }

  extend(key, side, page) {
    const current = this.answer.pages[key];
    const ids = new Set(current.rows.map(rowId));
    const added = page.rows.filter((row) => !ids.has(rowId(row)));
    const start = side === 'older' ? page.start : page.start - current.rows.length;
    const rows = side === 'older' ? [...added, ...current.rows] : [...current.rows, ...added];
    this.answer.pages[key] = { start: Math.max(0, start), total: page.total, rows };
  }

  window(key, { elId, before, after }) {
    const { rows, start, total } = this.answer.pages[key];
    const make = (position, count, noun, side, cursor) => {
      if (count <= 0 || !cursor) return null;
      const grow = (focus) => this.read({ key, side, cursor: rowId(cursor), elId, focus });
      const id = `work-${position}-${key}`;
      const retry = this.failures.get(key)?.options.side === side;
      this.controls.set(id, grow);
      return h(
        'button.btn.sm.ghost.work-more',
        { type: 'button', id, onclick: () => void grow(true) },
        retry ? 'Couldn’t load. Retry' : `Show ${plural(Math.min(count, STEP), noun)}`,
        h('span.dim', ` · ${count.toLocaleString('en-US')} not shown`),
      );
    };
    return {
      items: rows,
      above: make('above', start, before, 'older', rows[0]),
      below: make('below', total - start - rows.length, after, 'newer', rows.at(-1)),
    };
  }

  // Only scrolls made inside the full-screen pane can advance a window. Opening or focusing a
  // deep link leaves its initial window alone.
  watchScroll(scroll) {
    let intent = false;
    const arm = () => {
      intent = true;
    };
    const key = (event) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) arm();
    };
    const moved = (event) => {
      if (event.target !== scroll || !intent) return;
      intent = false;
      const bounds = scroll.getBoundingClientRect();
      for (const button of scroll.querySelectorAll('button.work-more')) {
        const rect = button.getBoundingClientRect();
        if (rect.top >= bounds.top && rect.bottom <= bounds.bottom) {
          void this.controls.get(button.id)?.(false);
          break;
        }
      }
    };
    scroll.addEventListener('wheel', arm, { passive: true });
    scroll.addEventListener('touchmove', arm, { passive: true });
    scroll.addEventListener('keydown', key);
    scroll.addEventListener('scroll', moved);
    return () => {
      scroll.removeEventListener('wheel', arm);
      scroll.removeEventListener('touchmove', arm);
      scroll.removeEventListener('keydown', key);
      scroll.removeEventListener('scroll', moved);
    };
  }
}
