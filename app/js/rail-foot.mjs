// The sidebar’s foot: Personas, and which build this is. It’s kept as the rows above it repaint, so the control the person
// is on stays.

import { client } from './client.mjs';
import { h, icon } from './dom.mjs';

/** Which build this is, in tiny text under Personas: “v0.3.0 · 1a2b3c4”, so a screenshot says which build it came from. */
function buildLine() {
  const b = client.config?.build;
  if (!b?.version) return null;
  return h(
    'p.rail-build',
    { 'aria-label': `Postbox version ${b.version}${b.commit ? `, commit ${b.commit}` : ''}` },
    `v${b.version}${b.commit ? ` · ${b.commit}` : ''}`,
  );
}

/** @param {(tab: string) => void} openSettings */
export function railFoot(openSettings) {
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
    buildLine(),
  );
  return { el, destroy() {} };
}
