// An item’s text as a person sees it, as page source for ev(): the whole item’s, or with `inside`, a selector, that
// part’s. Chromium gives the innerText of an item the browser skipped (content-visibility: auto, #712) as "", so such
// an item is read from a copy laid out out of view, which leaves the page’s layout and the view alone.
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
  for (const f of copy.querySelectorAll('iframe')) f.removeAttribute('src');
  box.append(copy);
  document.body.append(box);
  try { return part(copy)?.innerText ?? ''; } finally { box.remove(); }
}`;
