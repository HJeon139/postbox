// Sandbox pages for agent-written apps and Mermaid diagrams.
//
// Each page is served with the policy `sandbox allow-scripts allow-forms` (no allow-same-origin), so it runs in an
// opaque origin: it can’t read Postbox’s storage, cookies or DOM. Its content-security policy allows inline script
// and style (the agent’s code, and the kit and stylesheet Postbox inlines), images from /media/ or data: URLs, and
// nothing else — no fetch, no websockets, no forms, no nested frames. Bundled libraries come by message.
// The only way out is postMessage to Postbox, which handles it through the bridge. Only Postbox’s own page may frame
// it (frame-ancestors, #992).

import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { LIMITS } from '../shared/limits.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The policy for every sandbox page. Its first directive does what an iframe’s sandbox attribute does: the page
 * gets an opaque origin and may run scripts, nothing more. It’s sent by the server rather than set on the iframe
 * because some embedded browsers (the Claude desktop app’s browser pane) refuse to load frames that carry the
 * attribute. The host’s bridge only answers frames whose origin is opaque, so a page without it never runs.
 *
 * Its last directive names the one page that may frame it (#992): Postbox’s, at the origin the request came to
 * (`ancestor`, 127.0.0.1 or localhost on Postbox’s port, from the Host header the server checked). Postbox frames
 * these pages only by relative URLs, so its page and their frames always share that origin, in every embedder: the
 * page in a browser, in the Claude desktop app’s browser pane, and in view_app’s capture. The two spellings are
 * different origins, so naming both would let a page at one frame the other’s sandbox. It names the origin rather than
 * 'self', since this page’s own origin is opaque. `origin` is the listener’s, which agents name images by.
 * @param {string} origin @param {string} ancestor
 */
export function csp(origin, ancestor) {
  return [
    // allow-forms only lets a form’s submit event fire, for the app’s script to handle; form-action 'none' below still
    // stops the submission going anywhere (#1476).
    'sandbox allow-scripts allow-forms',
    "default-src 'none'",
    // Everything the page runs is inline: the agent’s code, the kit, and libraries sent over the bridge.
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    `img-src data: ${origin}/media/`,
    // Narration arrives as audio data over the bridge and plays from a blob: URL.
    'media-src blob:',
    // KaTeX’s fonts arrive inside its stylesheet as data: URLs.
    'font-src data:',
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${ancestor}`,
  ].join('; ');
}

// The kit, its stylesheet, Mermaid’s look and the diagram script are inlined into each page (and the check into a check frame’s), so a sandboxed page loads no
// files: some browsers (the Claude desktop app’s browser pane) block every request from an opaque origin.
const files = new Map();
function inline(rel, closer) {
  const path = fileURLToPath(new URL(`../app/${rel}`, import.meta.url));
  const mtime = statSync(path).mtimeMs;
  const hit = files.get(rel);
  if (hit?.mtime === mtime) return hit.text;
  // A closing tag inside the text would end the element early.
  const text = readFileSync(path, 'utf8').replaceAll(closer, closer.replace('/', '\\/'));
  files.set(rel, { mtime, text });
  return text;
}
const css = () => `<style>${inline('workbench.css', '</style')}</style>`;
const syntaxCache = new WeakMap();
const tagBoundary = (char) => !char || char === '>' || char === '/' || /\s/.test(char);
const findTag = (text, tag, from) => {
  for (let i = from; i <= text.length - tag.length; i++) if (text.slice(i, i + tag.length).toLowerCase() === tag) return i;
  return -1;
};

/** The closing angle bracket of an HTML tag, ignoring one inside a quoted attribute. */
function tagEnd(text, from) {
  let quote = '';
  let value = false;
  for (let i = from; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '=') value = true;
    else if (value && /\s/.test(char)) continue;
    else {
      if (value && (char === '"' || char === "'")) quote = char;
      value = false;
      if (char === '>') return i;
    }
  }
  return -1;
}

/** Inline script attributes and bodies, following script raw-text end tags without treating the regexp as an HTML parser. */
function inlineScripts(code) {
  const text = String(code);
  const scripts = [];
  let from = 0;
  while (from < text.length) {
    const open = findTag(text, '<script', from);
    if (open < 0) break;
    const nameEnd = open + '<script'.length;
    if (!tagBoundary(text[nameEnd])) {
      from = nameEnd;
      continue;
    }
    const openEnd = tagEnd(text, nameEnd);
    if (openEnd < 0) break;
    let close = findTag(text, '</script', openEnd + 1);
    while (close >= 0 && !tagBoundary(text[close + '</script'.length])) close = findTag(text, '</script', close + 2);
    if (close < 0) break;
    const closeEnd = tagEnd(text, close + '</script'.length);
    if (closeEnd < 0) break;
    scripts.push({ attributes: text.slice(nameEnd, openEnd), body: text.slice(openEnd + 1, close) });
    from = closeEnd + 1;
  }
  return scripts;
}

/** Syntax errors in an app’s inline JavaScript, with the script and source position. */
export function scriptSyntaxErrors(code) {
  const errors = [];
  let script = 0;
  for (const { attributes, body } of inlineScripts(code)) {
    script++;
    const type = attributes.match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (type && !['text/javascript', 'application/javascript'].includes(type)) continue;
    // App code is capped at 600,000 characters and parsed once per cached version, so this synchronous pass stays
    // bounded while recovering diagnostics the sandboxed browser hides (#328).
    try {
      new vm.Script(body, { filename: `app-script-${script}.js` });
    } catch (error) {
      const lines = String(error.stack ?? '').split('\n');
      const line = Number(lines[0]?.match(/:(\d+)$/)?.[1]) || 1;
      const column = Math.max(1, (lines[2]?.indexOf('^') ?? 0) + 1);
      errors.push(`${error.name}: ${error.message} (script ${script}, line ${line}, column ${column})`);
    }
  }
  return errors;
}

function versionSyntaxErrors(version) {
  if (!syntaxCache.has(version)) syntaxCache.set(version, scriptSyntaxErrors(version.code));
  return syntaxCache.get(version);
}

/** The page for one version of an agent-written app. `ancestor`: the origin of the page that may frame it (csp). */
export function sandboxPage({ origin, ancestor, app, version, theme, check }) {
  // The kit can’t import /shared/ (the page loads no files), so the limits it enforces come with the page.
  const init = {
    appId: app.id,
    version: version.v,
    title: app.title,
    check: !!check,
    limits: { eventBytes: LIMITS.eventBytes },
    syntaxErrors: versionSyntaxErrors(version),
  };
  const html = `<!doctype html>
<html lang="en" data-theme="${theme}" class="stage pb-sandbox">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(app.title)}</title>
${css()}
<script>${inline('kit/drawn.js', '</script')}</script>
<script>${inline('kit/size.js', '</script')}</script>
<script>${inline('kit/mermaid-style.js', '</script')}</script>
<script data-init="${esc(JSON.stringify(init))}">${inline('kit/kit.js', '</script')}</script>
<script>${inline('kit/graph-cycles.js', '</script')}</script>
<script>${inline('kit/graph-labels.js', '</script')}</script>
<script>${inline('kit/graph-layout.js', '</script')}</script>
<script>${inline('kit/graph-svg.js', '</script')}</script>
<script>${inline('kit/graph.js', '</script')}</script>
<script>${inline('kit/explore.js', '</script')}</script>
<script>${inline('kit/narration.js', '</script')}</script>
<script>${inline('kit/frames.js', '</script')}</script>
<script>${inline('kit/links.js', '</script')}</script>
<script>${inline('kit/publish.js', '</script')}</script>
<script>${inline('kit/send.js', '</script')}</script>
${check ? `<script>${inline('kit/check-layout.js', '</script')}</script>\n<script>${inline('kit/check-controls.js', '</script')}</script>\n<script>${inline('kit/check-text.js', '</script')}</script>\n<script>${inline('kit/check-view.js', '</script')}</script>\n<script>${inline('kit/check-boxes.js', '</script')}</script>\n<script>${inline('kit/check-marks.js', '</script')}</script>\n<script>${inline('kit/check.js', '</script')}</script>\n` : ''}</head>
<body>
${version.code}
</body>
</html>`;
  return { html, csp: csp(origin, ancestor) };
}

/** A page that renders one Mermaid diagram, sent to it by postMessage. `ancestor` as for sandboxPage. */
export function mermaidPage({ origin, ancestor, theme }) {
  const html = `<!doctype html>
<html lang="en" data-theme="${theme}" class="pb-sandbox pb-diagram">
<head>
<meta charset="utf-8">
${css()}
<style>body { background: var(--sunk); margin: 0; padding: 12px; } #out svg { max-width: 100%; height: auto; display: block; margin: 0 auto; } .err { color: var(--alert-ink); font-size: 12px; }</style>
</head>
<body><div id="out" role="img" aria-label="Diagram"></div>
<script>${inline('kit/mermaid-style.js', '</script')}</script>
<script>${inline('kit/diagram.js', '</script')}</script>
</body>
</html>`;
  return { html, csp: csp(origin, ancestor) };
}
