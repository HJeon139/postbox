// A scheduled wake’s transcript line, kept outside thread.mjs at its size ceiling.

import { api } from './client.mjs';
import { h, icon, timeOf } from './dom.mjs';
import { toast } from './ui.mjs';

/** What the wake does or did, after its agent’s handle. A wake with checks waits for a pull request’s, or its review (#1614, #2643). @param {any} item */
function wakeState(item) {
  if (item.status === 'canceled') return ' won’t wake itself (canceled)';
  if (item.retryStopped) return ' stopped retrying its scheduled wake after an hour of network errors; use Retry on its last failed reply';
  if (item.status === 'ended') return ` stopped watching ${item.checks}: it was merged or closed, or a week passed`;
  if (item.status === 'replaced') return ` stopped watching ${item.checks}: its own wait took over`;
  if (item.status !== 'pending') return ` woke itself at ${timeOf(item.at)}`;
  if (item.retryAttempt) return ` will retry its scheduled wake at ${timeOf(item.at)} after a network error · attempt ${item.retryAttempt}`;
  if (item.follow) return ` is watching ${item.checks}, and wakes at a review, a label change or new check results`;
  if (item.checks) return ` will wake itself when ${item.checks}’s checks end or it’s reviewed or relabeled, or at ${timeOf(item.at)}`;
  return ` will wake itself at ${timeOf(item.at)}`;
}

/** @param {any} item */
export function scheduledWakeLine(item) {
  return h(
    'div.col.sys-line',
    icon('clock', 'i-sm'),
    h('b', item.handle),
    wakeState(item),
    item.note ? ` · “${item.note}”` : '',
    item.status === 'pending' && !item.retryStopped
      ? [
          ' · ',
          h(
            'button.btn.sm.ghost',
            {
              type: 'button',
              onclick: () => api(`/api/schedules/${item.scheduleId}/cancel`, {}).catch((e) => toast({ title: 'Couldn’t cancel', text: e.message })),
            },
            'Cancel',
          ),
        ]
      : null,
  );
}
