// A save that narrows what an agent’s running work may do asks first (#2156; server/narrow-save.mjs). The server refuses
// it with code “narrows” and a message naming the work it would stop; this asks the person, once, for whichever save
// it was (api() in client.mjs sends it again, confirmed). Keeping the old setting saves nothing, and the work runs on.

import { client } from './client.mjs';
import { h } from './dom.mjs';
import { openDialog } from './ui.mjs';

/**
 * Asks whether to save and stop the work. Resolves true to save, false to keep the old setting.
 * @param {string} text  the server’s message: “Saving this stops @coder’s running work: npm test.”
 * @returns {Promise<boolean>}
 */
function confirmNarrowing(text) {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (/** @type {boolean} */ go) => {
      answered = true;
      resolve(go);
      dlg.close();
    };
    const keep = h('button.btn', { type: 'button', onclick: () => answer(false) }, 'Keep the old setting');
    const save = h('button.btn.danger', { type: 'button', onclick: () => answer(true) }, 'Save and stop the work');
    const dlg = openDialog({
      title: 'Stop the running work?',
      role: 'alertdialog',
      body: [h('p', text), h('p.dim', 'The old setting stays until the work ends unless you stop it now.')],
      foot: [keep, save],
      // Keeping is first, as for anything that ends work.
      initialFocus: () => keep,
      onClose: () => answered || resolve(false),
    });
  });
}

client.confirmNarrowing = confirmNarrowing;
