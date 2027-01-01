// The stand-in’s line in a room (designs/architecture/stand-in.md, “How a decision shows”): what it decided in the
// person’s place, from “Stand-in”, never in the person’s voice, with its reasons and evidence under Why. It asks for
// nothing: it’s there for the person to read when they come back.

import { h, icon } from './dom.mjs';

/** @param {any} it  a system item of variant stand-in */
export function standInLine(it) {
  const evidence = Array.isArray(it.evidence) ? it.evidence : [];
  return h(
    'div.col.sys-line.stand-in-line',
    { 'data-stand-in': it.standIn?.decision ?? '' },
    h(
      'div',
      h('span', icon('agent', 'i-sm'), ' ', it.text ?? ''),
      h(
        'details',
        h('summary', 'Why'),
        h('p', it.why ?? ''),
        evidence.length ? h('ul', ...evidence.map((/** @type {string} */ e) => h('li', e))) : null,
        h('p', `You can tell @${it.handle} otherwise.`),
      ),
    ),
  );
}
