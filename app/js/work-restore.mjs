// Confirm and restore a single file from full-screen Work.
import { formatBytes, signed } from '/shared/work.mjs';
import { api } from './client.mjs';
import { h } from './dom.mjs';
import { openDialog, toast } from './ui.mjs';

export function confirmRestore(threadId, f) {
  const by = f.handles.join(', ');
  const name = f.rel.replace(/^.*\//, '');
  /** @type {ReturnType<typeof openDialog> | null} */
  let dlg = null;
  const go = async (button) => {
    button.disabled = true;
    try {
      await api(`/api/threads/${threadId}/work/files/${f.id}/restore`, {});
      dlg?.close();
      toast({ title: f.before?.exists ? `Restored ${name}` : `Removed ${name}` });
    } catch (e) {
      button.disabled = false;
      toast({ title: 'Postbox didn’t change the file', text: e.message, level: 'blocking' });
    }
  };
  dlg = openDialog({
    title: f.before?.exists ? `Restore ${name}?` : `Remove ${name}?`,
    sub: f.path,
    body: h(
      'p',
      f.before?.exists
        ? `Postbox writes back the copy it kept from before ${by} first changed it (${formatBytes(f.before.size ?? 0)}). What’s there now (${signed(f.added, f.deleted)}) is lost unless it’s committed.`
        : `It didn’t exist before ${by} created it, so Postbox deletes it.`,
      ' The agents read that you did on their next turn. If the file changed since their last change, Postbox leaves it alone.',
    ),
    foot: [
      h('button.btn', { type: 'button', onclick: () => dlg?.close() }, 'Cancel'),
      h('button.btn.danger', { type: 'button', onclick: (e) => go(e.currentTarget) }, f.before?.exists ? 'Restore' : 'Remove'),
    ],
  });
}
