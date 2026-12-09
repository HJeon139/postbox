// What the open-cards tests share (#2113, designs/508/2113-open-cards.md).

const ASKING = ['choice', 'form', 'confirm', 'review'];

/** Whether a card can still wait, so needOf can make a need of it for some session and turns: the test written out again. */
export function isCard(/** @type {any} */ it) {
  if (['hop', 'permission', 'toolask', 'viewask'].includes(it?.kind)) return it.status === 'open';
  if (it?.kind === 'block') return !it.answered && (ASKING.includes(it.block?.type) || it.question === true);
  return it?.kind === 'agent' && ((it.status === 'failed' && !it.dismissed) || (it.asks != null && !it.asksSeen));
}
