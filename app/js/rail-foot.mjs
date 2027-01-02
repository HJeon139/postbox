// The sidebar’s foot: Personas, and which build this is, with the button that offers a newer one (update-button.mjs).
// It’s kept as the rows above it repaint, so its motion plays on and the control the person is on stays.

import { client } from './client.mjs';
import { fill, h, icon } from './dom.mjs';
import { updateButton } from './update-button.mjs';

/** The version this page last showed, so the one an update brought can be seen to come. */
let was = '';

/** @param {(tab: string) => void} openSettings */
export function railFoot(openSettings) {
  const build = h('p.rail-build', { role: 'status', tabindex: '-1' });
  const line = h('div.rail-version', build);
  /** Which build this is, in tiny text: “v0.3.0 · 1a2b3c4”, so a screenshot says which build it came from. */
  const paint = () => {
    const b = client.config?.build;
    const closing = update?.closing() ?? false;
    line.hidden = !b?.version;
    const text = closing ? 'Restarting' : `v${b?.version}${b?.commit ? ` · ${b.commit}` : ''}`;
    if (!b?.version || build.textContent === text) return;
    fill(build, closing ? icon('retry', 'i-sm') : null, text);
    build.classList.toggle('spins', closing);
    build.classList.toggle('rolls', !closing && was !== '' && was !== b.version);
    if (!closing) was = b.version;
    if (closing) build.removeAttribute('aria-label');
    else build.setAttribute('aria-label', `Postbox version ${b.version}${b.commit ? `, commit ${b.commit}` : ''}`);
  };
  /** @type {ReturnType<typeof updateButton> | undefined} */
  let update;
  update = updateButton(build, () => paint());
  paint();
  line.append(update.button);
  const el = h(
    'div.rail-foot',
    h(
      'button.row',
      {
        type: 'button',
        style: { minHeight: '32px', background: 'none', font: 'inherit', width: '100%', cursor: 'pointer' },
        onclick: () => openSettings('personas'),
      },
      icon('edit', 'dim'),
      h('span.name.dim', { style: { textAlign: 'left' } }, 'Personas'),
    ),
    line,
    update.card,
  );
  return { el, destroy: update.destroy };
}
