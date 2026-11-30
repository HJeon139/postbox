// An item’s text as a person sees it, as page source for ev(): the whole item’s, or with `inside`, a selector, the
// text of that part of it. An item off screen is skipped by the browser (content-visibility: auto, #712), and Chromium
// gives the innerText of a skipped item, and of anything in it, as "", so a reply below the view read as blank. Such
// an item is read from a copy laid out out of view, which reads as the item would on screen and leaves the page’s own
// layout, and the view, alone. items(), the tester’s look (look-step.mjs) and the run’s reading of cards and reviews
// (run-files.mjs) all read with it.
export const SHOWN = String.raw`(n, inside) => {
  const part = (item) => (inside ? item.querySelector(inside) : item);
  const text = part(n)?.innerText ?? '';
  // Only a skipped item reads empty while it holds text. Any other is read where it is, which saves the copy.
  if (text.trim() || !part(n)?.textContent.trim()) return text;
  const box = Object.assign(document.createElement('div'), { className: n.parentElement.className.replace(/\bcv-skip\b/, '') });
  box.style.cssText = 'position:fixed;left:-100000px;top:0;width:' + n.getBoundingClientRect().width + 'px;contain:strict;height:1px;overflow:hidden';
  const copy = n.cloneNode(true);
  // A frame loads its page when it joins the document, so an app’s copy would ask the server for the app again. A
  // frame adds nothing to the text.
  for (const f of copy.querySelectorAll('iframe')) for (const a of ['src', 'srcdoc']) f.removeAttribute(a);
  box.append(copy);
  document.body.append(box);
  try { return part(copy)?.innerText ?? ''; } finally { box.remove(); }
}`;
