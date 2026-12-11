// Where each of a conversation’s changed files stands in git, for Work (app/js/work.mjs): asked of the server when
// Work opens and again as turns end, commits and pushes land and files are restored, and shared by the pane’s two
// forms.

import { client } from './client.mjs';

// A turn ending, a commit or a restore changes where files stand.
export function workChangesGit({ type, data }, threadId) {
  if (data?.convId !== threadId) return false;
  if (type === 'work.patch') return Boolean(data.patch.status || data.patch.restored);
  return type === 'work.add' && ['commit', 'push', 'restore'].includes(data.entry.kind);
}

/**
 * Where each change stands, asked of git when Work opens and again once a turn ends, a commit or push lands, or a
 * file is restored. Calls back everyone listening on every answer; the pane’s two forms share one.
 * @param {string} threadId
 */
export function watchGit(threadId) {
  const g = { data: /** @type {any} */ (null), error: '' };
  const listeners = new Set();
  let timer = 0;
  let stopped = false;
  const load = async () => {
    try {
      const r = await fetch(`/api/threads/${threadId}/work/git`, { cache: 'no-store' });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error ?? `The server answered ${r.status}.`);
      g.data = data;
      g.error = '';
    } catch (e) {
      g.error = e.message;
    }
    if (!stopped) for (const fn of [...listeners]) fn();
  };
  const off = client.on((ch) => {
    if (workChangesGit(ch, threadId)) {
      clearTimeout(timer);
      timer = setTimeout(load, 800);
    }
  });
  void load();
  return Object.assign(g, {
    /** @param {() => void} fn  @returns {() => void} */
    listen(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    stop() {
      stopped = true;
      off();
      clearTimeout(timer);
    },
  });
}
