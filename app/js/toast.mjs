import { $, h, icon } from './dom.mjs';
import { addToast, removeToast } from './toast-stack.mjs';

export function toast({ title, text = '', ring = null, action = null, level = 'info', timeout = 8000 }) {
  const box = $('#toasts');
  const close = () => removeToast(el);
  const el = h(
    'div.toast',
    { class: level === 'info' ? 'plain' : '', role: level === 'blocking' ? 'alert' : 'status' },
    ring,
    h('div.t-body', h('b', title), text ? h('span.small', text) : null),
    action
      ? h(
          'button.btn.sm',
          {
            onclick: () => {
              close();
              action.run();
            },
          },
          action.label,
        )
      : null,
    h('button.btn.icon.sm.ghost', { 'aria-label': 'Dismiss', onclick: close }, icon('x')),
  );
  addToast(box, el);
  if (timeout) setTimeout(close, timeout);
  return close;
}
