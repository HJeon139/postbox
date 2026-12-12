// Screenshots for the UAT docs (tests/uat/): plays the demo in headless Chromium, then captures each UI
// component on its own, cropped to the element, at 1280 px in light mode.
//
//   node tools/shoot-uat.mjs            → tests/uat/screenshots/<component>.png
//   ONLY=rail,composer node tools/shoot-uat.mjs   to retake some
//
// Each spec names the view to open, how to find the element (a JS expression that returns it), and
// optionally what to do first (open a menu, type into the composer).

import { mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from '../server/index.mjs';
import { js, launch, sleep } from './browser.mjs';
import { play } from './demo.mjs';
import { demoUI } from './demo-ui.mjs';
import { FIXTURE_PERSON } from './fixture-person.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'tests', 'uat', 'screenshots');
// PB_PORT moves it, so sessions working in parallel don’t collide.
const PORT = Number(process.env.PB_PORT ?? 4291);
// The window’s height: a taller shot gets a taller window for itself (capture).
const WINDOW = 1000;
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;

// Finders: JS expressions run in the page.
const item = (text) => `[...document.querySelectorAll('.transcript > .item')].find((n) => n.textContent.includes(${js(text)}))`;
const block = (title) =>
  `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.block-head, .app-head, .appframe') && n.textContent.includes(${js(title)}))`;
const q = (sel) => `document.querySelector(${js(sel)})`;
/** Captures taken during the demo, at the moment a scene is on screen: [scene, name, finder, prepare?]. */
const DURING = [
  ['15-permission', 'permission-card', item('Let indexer run a command')],
  ['15b-refusal', 'refusal-card', item('Refused: indexer’s subagent')],
  ['15b-refusal', 'activity-steps', `[...document.querySelectorAll('.transcript details.activity')].at(-1)?.closest('.item')`, 'open-activity-last'],
  ['10-plus-menu', 'plus-menu', q('.menu'), 'plus'],
  ['10-plus-menu', 'proposal-card', item('New teammate')],
  ['09-errors', 'failed-reply', `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.callout[role=alert]'))`],
  // An invalid block is refused outright (#1319), so the shot is the reply that says in words what it held.
  ['09-errors', 'invalid-block', item('wasn’t shown, so in words')],
  ['09-errors', 'app-crashed', item('stopped working')],
  ['09-errors', 'stopped-reply', item('Stopped by you')],
];
// Not taken: a queued message, which no UAT page shows (since #1437 it waits behind its agent’s mail button in the
// Agents section), and, since the demo doesn’t show them, the chain’s stop line (its chain ends long before the cap of
// 1,000 wakes) and a side thread’s link and panel (agents wake each other in the conversation since #372). Their UAT
// pages say how to reach each one.

/** Captures after the demo: [name, hash or thread title, finder, prepare?]. */
const AFTER = [
  ['top-bar', 'Index planning', q('header.topbar')],
  ['postbox-menu', 'Index planning', q('.menu'), 'postbox-menu'],
  ['conversation-menu', 'Index planning', q('.dialog'), 'conversation-menu'],
  ['rail', 'Index planning', q('nav.rail')],
  ['rail-row', 'Index planning', q('nav.rail a.row[aria-current]')],
  ['agents-section', 'Index planning', q('nav.rail .agents-sec')],
  ['threads-view', 'threads', q('main.threads-view')],
  ['composer', 'Asset explorer', q('.composer')],
  ['mention-menu', 'Index planning', q('.mention-menu, .menu'), 'mention'],
  ['empty-conversation', 'Agent memory papers', q('.transcript')],
  ['user-message', 'Asset explorer', `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.me-card'))`],
  [
    'agent-reply',
    'Asset explorer',
    `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.who pb-ring') && n.querySelector('.md p'))`,
  ],
  ['activity-line', 'Index the shelf', `[...document.querySelectorAll('.transcript details.activity')].at(0)?.closest('.item')`, 'open-activity'],
  // The turn’s line is its activity line now; under the reply is the list of what the turn made (app/js/work-list.mjs).
  [
    'work-chip',
    'Citation fixes',
    `[...document.querySelectorAll('.transcript .wl-rows')].find((n) => n.textContent.includes('Citation preview'))?.closest('.item')`,
  ],
  ['work-view', 'work:Citation fixes', q('aside.workpane')],
  ['explainer-citations', 'ReAct, step by step', item('Step 1')],
  ['citation-card', 'ReAct, step by step', q('.hovercard'), 'cite'],
  ['glossary-term', 'ReAct, step by step', item('observation budget')],
  ['mermaid-diagram', 'ReAct, step by step', `document.querySelector('.diagram')`],
  ['math', 'ReAct, step by step', `document.querySelector('.md-math[data-display="true"]')`],
  ['reply-in-thread', 'ReAct, step by step', `[...document.querySelectorAll('.msg-actions')].find((n) => n.textContent.includes('repl'))?.closest('.item')`],
  ['shared-summary', 'ReAct, step by step', `document.querySelector('.shared-card')?.closest('.item')`],
  ['topic-thread-panel', 'topic', q('aside.sidepanel')],
  ['compaction-divider', 'Index planning', `[...document.querySelectorAll('.transcript > .item')].find((n) => n.textContent.includes('Context compacted'))`],
  ['system-wake-line', 'Index planning', `[...document.querySelectorAll('.transcript > .item')].find((n) => /(wake|woke) itself/.test(n.textContent))`],
  ['progress-block', 'Index planning', block('Index the shelf')],
  [
    'choice-block',
    'Catalog tour',
    `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.chips button') && n.querySelector('.block'))`,
  ],
  [
    'form-block',
    'Catalog tour',
    `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.block form, .block input, .block select'))`,
  ],
  ['table-block', 'Catalog tour', `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.block table'))`],
  ['card-block', 'Catalog tour', `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.block dl.facts'))`],
  ['confirm-block', 'Catalog tour', `[...document.querySelectorAll('.transcript > .item')].find((n) => n.textContent.includes('Remove 14 passages'))`],
  ['image-block', 'Catalog tour', `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.block img'))`],
  [
    'code-block',
    'Catalog tour',
    `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.block pre') && n.textContent.includes('Copy'))`,
  ],
  ['review-block', 'Search schema spec', `[...document.querySelectorAll('.transcript > .item')].find((n) => n.querySelector('.rv-doc'))`],
  ['agent-app', 'Asset explorer', `document.querySelector('.appframe')?.closest('.item')`],
  ['app-version-menu', 'Asset explorer', q('.menu'), 'app-versions'],
  ['chart-app', 'Asset dashboard', `document.querySelector('.appframe')?.closest('.item')`],
  ['narration-player', 'ReAct, out loud', `document.querySelector('.appframe')?.closest('.item')`],
  ['diagram-lint', 'Indexing pipeline', q('.transcript')],
  ['new-agent-sheet', 'Asset explorer', q('.dialog'), 'new-agent'],
  ['new-room-sheet', 'Asset explorer', q('.dialog'), 'new-room'],
  ['rename-sheet', 'Index planning', q('.dialog'), 'rename'],
  ['delete-conversation-sheet', 'Index planning', q('.dialog[role=alertdialog]'), 'delete-conversation'],
  ['delete-session-sheet', 'Index planning', q('.dialog'), 'delete-session'],
  ['command-palette', 'Asset explorer', q('.dialog'), 'palette'],
  ['settings-appearance', 'Asset explorer', q('.dialog'), 'settings:appearance'],
  ['settings-personas', 'Asset explorer', q('.dialog'), 'settings:personas'],
  ['settings-persona-editor', 'Asset explorer', q('.dialog'), 'settings:persona-edit'],
  ['settings-projects', 'Asset explorer', q('.dialog'), 'settings:projects'],
  ['settings-connection', 'Asset explorer', q('.dialog'), 'settings:connection'],
  ['folder-picker', 'Asset explorer', q('.dialog'), 'folder-picker'],
  ['toast', 'Asset explorer', q('.toast'), 'toast'],
  ['app-fullscreen', 'Asset explorer', q('.fullscreen'), 'app-fullscreen'],
  // Near the end: it sends a message, which wakes the conversation’s agent.
  ['image-attachment', 'Asset explorer', `document.querySelector('.transcript .att-image')?.closest('.item')`, 'image-attachment'],
];

const PREPARE = {
  // The scene may already have the menu open, and a second click on + closes it (#29).
  plus: `document.querySelector('.menu') || document.querySelector('[aria-label="Add a file, an agent or a command"]').click()`,
  'postbox-menu': `document.querySelector('button.brand').click()`,
  'conversation-menu': `document.getElementById('conversation-actions').click()`,
  mention: `(() => { const t = document.getElementById('composer-input'); t.focus(); t.value = '@'; t.setSelectionRange(1, 1); t.dispatchEvent(new Event('input', { bubbles: true })); })()`,
  'open-activity': `document.querySelector('.transcript details.activity')?.setAttribute('open', '')`,
  'open-activity-last': `(() => { const d = [...document.querySelectorAll('.transcript details.activity')].at(-1); d?.setAttribute('open', ''); d?.querySelector('li.thought details')?.setAttribute('open', ''); })()`,
  cite: `(() => { const c = document.querySelector('.cite'); c.scrollIntoView({ block: 'center' }); c.focus(); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`,
  'app-versions': `document.querySelector('.appframe [aria-haspopup="menu"]')?.click()`,
  'new-agent': `(() => { document.querySelector('[aria-label="Add a file, an agent or a command"]').click(); [...document.querySelectorAll('.menu .mi')].find((b) => b.textContent.includes('From a boilerplate')).click(); })()`,
  'new-room': `document.querySelector('[aria-label="New room"]').click()`,
  rename: `document.getElementById('conversation-actions').click()`,
  'delete-conversation': `(() => { document.getElementById('conversation-actions').click(); document.querySelector('.dialog .d-foot button.danger').click(); })()`,
  'delete-session': `(() => { const c = document.querySelector('#composer-input'); c.focus(); c.value = '/delete'; c.dispatchEvent(new Event('input', { bubbles: true })); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`,
  palette: `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))`,
  // Settings opens on Profile (#558), so the Appearance shot goes to its tab.
  'settings:appearance': `(() => { document.querySelector('[aria-label="Settings"]').click(); [...document.querySelectorAll('.dialog [role=tab]')].find((t) => t.textContent === 'Appearance').click(); })()`,
  'settings:personas': `(() => { document.querySelector('[aria-label="Settings"]').click(); [...document.querySelectorAll('.dialog [role=tab], .dialog button')].find((b) => b.textContent.trim() === 'Personas').click(); })()`,
  'settings:persona-edit': `(() => { document.querySelector('[aria-label="Settings"]').click(); [...document.querySelectorAll('.dialog [role=tab], .dialog button')].find((b) => b.textContent.trim() === 'Personas').click(); setTimeout(() => [...document.querySelectorAll('.dialog button')].find((b) => b.textContent.trim() === 'Edit').click(), 100); })()`,
  'settings:projects': `(() => { document.querySelector('[aria-label="Settings"]').click(); [...document.querySelectorAll('.dialog [role=tab], .dialog button')].find((b) => b.textContent.trim() === 'Projects').click(); })()`,
  'settings:connection': `(() => { document.querySelector('[aria-label="Settings"]').click(); [...document.querySelectorAll('.dialog [role=tab], .dialog button')].find((b) => b.textContent.trim() === 'Backends').click(); })()`,
  'folder-picker': `(() => { document.querySelector('[aria-label="Add a file, an agent or a command"]').click(); [...document.querySelectorAll('.menu .mi')].find((b) => b.textContent.includes('From the project folder')).click(); })()`,
  'app-fullscreen': `document.querySelector('.appframe [aria-label="Full screen"]')?.click()`,
  // Sends a message with a drawn PNG and an SVG attached, through the app’s own upload, and waits for the thumbnail.
  'image-attachment': `(async () => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 400;
    const g = c.getContext('2d');
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    g.fillStyle = css('--sunk');
    g.fillRect(0, 0, 640, 400);
    g.fillStyle = css('--accent');
    g.fillRect(40, 40, 260, 28);
    g.fillStyle = css('--line-strong');
    for (let i = 0; i < 6; i++) g.fillRect(40, 100 + i * 44, 560 - i * 50, 18);
    const png = new File([await new Promise((r) => c.toBlob(r, 'image/png'))], 'Screenshot of the shelf.png', { type: 'image/png' });
    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'], 'shelf-diagram.svg', { type: 'image/svg+xml' });
    const { uploadFile } = await import('/app/js/upload-file.mjs');
    const { api } = await import('/app/js/client.mjs');
    const attachments = [];
    for (const f of [png, svg]) {
      const up = await uploadFile(f);
      attachments.push({ kind: 'file', name: f.name, size: f.size, type: f.type, fileId: up.id });
    }
    const id = location.hash.match(/#\\/t\\/([^/]+)/)[1];
    await api('/api/threads/' + id + '/messages', { text: 'Here’s what the shelf looks like now.', attachments, sendNow: true });
    for (let i = 0; i < 50 && !document.querySelector('.transcript .att-image img')?.complete; i++) await new Promise((r) => setTimeout(r, 100));
  })()`,
  toast: `import('/app/js/ui.mjs').then((m) => m.toast({ title: 'Archived @critic’s session', action: { label: 'Restore', run: () => {} } }))`,
};

await mkdir(OUT, { recursive: true });
const dataDir = join(tmpdir(), `pb-uat-${process.pid}`);
const app = await start({ port: PORT, dataDir, fresh: true, demo: true, quiet: true, account: FIXTURE_PERSON });
const origin = `http://127.0.0.1:${PORT}`;
const page = await launch();
await page.size(1280, WINDOW, { theme: 'light' });
let loads = 0;
const goto = async (hash) => {
  // Each view opens as its address says: a conversation’s Work stays open only where the address asks for it, not
  // because an earlier view left it open in this browser.
  await page
    .evaluate(`(() => { try { for (const k of Object.keys(localStorage)) if (k.startsWith('pb-work-')) localStorage.removeItem(k); } catch {} })()`)
    .catch(() => {});
  await page.goto(`${origin}/?v=${++loads}${hash}`);
  await sleep(1200);
};

/**
 * What in the shot hasn’t finished drawing, as a list of names: empty once everything has. A diagram’s and an app’s
 * frame load only as they near the view (#695), and are drawn once they’ve taken their size (`data-sized`) or say
 * they failed; an app far from the view has no frame until it nears it again. Images load lazily too, and math
 * renders after the text (#2245).
 */
const undrawn = (finder) => `(() => {
  const el = ${finder};
  if (!el) return [];
  // Only what shows in the shot, which is cut at 2400 px: a part scrolled out of its panel never loads, and isn’t shot.
  const top = el.getBoundingClientRect().top;
  const inShot = (n) => {
    let { top: a, bottom: b } = n.getBoundingClientRect();
    b = Math.min(b, top + 2400);
    for (let p = n.parentElement; p; p = p.parentElement) {
      if (getComputedStyle(p).overflowY === 'visible') continue;
      const r = p.getBoundingClientRect();
      a = Math.max(a, r.top);
      b = Math.min(b, r.bottom);
    }
    return b > a;
  };
  const all = (sel) => [el, ...el.querySelectorAll(sel)].filter((n) => n.matches(sel) && inShot(n));
  return [
    ...all('iframe[title="Diagram"]').filter((f) => !f.dataset.sized && !f.dataset.failed).map(() => 'a diagram'),
    ...all('.app-body')
      .filter((b) => !b.querySelector('iframe.app-iframe[data-sized]') && (!b.querySelector('.app-placeholder') || /Checking/.test(b.textContent)))
      .map((b) => 'app ' + b.dataset.appId),
    ...all('img').filter((i) => !i.complete || !i.naturalWidth).map((i) => 'image ' + (i.alt || i.src)),
    ...all('.md-math:not(.rendered)').map(() => 'math'),
  ];
})()`;

const missing = [];
const notDrawn = [];
async function capture(name, finder, prepare) {
  if (ONLY && !ONLY.has(name)) return;
  if (prepare) {
    await page.evaluate(PREPARE[prepare]).catch((e) => console.log(`  prepare ${prepare}: ${e.message}`));
    await sleep(700);
  }
  // A shot taller than the window gets a window that holds it, before anything draws: Chromium’s capture beyond the
  // window grows it only for the shot, which lays the conversation out again after the wait, and lazy frames that came
  // into view then were shot blank (#2245). Back to the usual size after the shot.
  const tall = await page.evaluate(
    `(() => { const el = ${finder}; return el ? Math.ceil(Math.min(Math.max(el.getBoundingClientRect().height, el.scrollHeight), 2400)) + 160 : 0; })()`,
  );
  if (tall > WINDOW) await page.size(1280, tall, { theme: 'light' });
  try {
    await shoot(name, finder);
  } finally {
    if (tall > WINDOW) await page.size(1280, WINDOW, { theme: 'light' });
  }
}

/** Shoots what the finder finds, once what’s in the shot has drawn, cropped to it. */
async function shoot(name, finder) {
  const found = await page.evaluate(`(() => { const el = ${finder}; el?.scrollIntoView({ block: 'center' }); return !!el; })()`);
  // What’s in view draws first, then the shot is measured: a diagram takes its drawn height only once it’s drawn.
  const drawn = found && (await page.waitFor(`${undrawn(finder)}.length === 0`, { timeout: 20000 }).catch(() => false));
  if (found && !drawn) {
    notDrawn.push(name);
    console.log(`  not drawn: ${name} (${(await page.evaluate(undrawn(finder)).catch(() => [])).join(', ')}), so no shot taken`);
    return;
  }
  const rect = await page.evaluate(`(() => {
    const el = ${finder};
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8 + scrollY), width: Math.min(r.width + 16, innerWidth), height: Math.min(r.height + 16, 2400) };
  })()`);
  if (!rect || rect.width < 4 || rect.height < 4) {
    missing.push(name);
    console.log(`  missing: ${name}`);
    return;
  }
  await sleep(300);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { ...rect, scale: 1 }, captureBeyondViewport: false });
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
  console.log(`  ${name}.png  ${Math.round(rect.width)}×${Math.round(rect.height)}`);
}

let hash = '#/';
try {
  await goto(hash);
  await play({
    origin,
    speed: 0.3,
    log: (m) => console.log(`· ${m}`),
    view: async (h) => {
      hash = h;
      await goto(h);
    },
    shot: async (scene, { prepare } = {}) => {
      const due = DURING.filter(([s]) => s === scene);
      for (const [, name, finder, prep] of due) {
        await goto(hash);
        // The scene’s prepare step gets the demo’s UI (tools/demo.mjs), as in tools/shoot-app.mjs, not the raw page (#832).
        if (prepare) await prepare(demoUI(page));
        await capture(name, finder, prep);
      }
    },
  });
  // After the demo: every remaining view.
  const st = await (await fetch(`${origin}/api/state`)).json();
  const byTitle = (t) => Object.values(st.state.threads).find((x) => x.title === t);
  const topic = Object.values(st.state.threads).find((x) => x.kind === 'topic');
  const project = Object.values(st.state.projects)[0];
  /** The hash a view after the demo opens at, or null when the demo made no such thread. @param {string} where */
  const hashFor = (where) => {
    if (where.startsWith('#')) return where;
    if (where.startsWith('work:')) return `#/t/${byTitle(where.slice(5))?.id}?work`;
    if (where === 'threads') return `#/p/${topic?.projectId ?? project.id}/threads`;
    if (where === 'topic') return topic ? `#/t/${topic.parentId}/side/${topic.id}` : null;
    return `#/t/${byTitle(where)?.id}`;
  };
  for (const [name, where, finder, prep] of AFTER) {
    if (ONLY && !ONLY.has(name)) continue;
    // A view the demo no longer makes (#832) is a shot not captured: the rest are still taken, and the run fails at the end.
    const at = hashFor(where);
    if (!at) {
      console.log(`  missing: ${name} (the demo made no ${where} thread)`);
      missing.push(name);
      continue;
    }
    await goto(at);
    await capture(name, finder, prep);
  }
} finally {
  // A shot the demo no longer makes fails the run once the rest are taken, so its finder or its scene gets fixed.
  if (missing.length) {
    console.log(`\nNot captured: ${missing.join(', ')}. Fix each finder in DURING or AFTER, or the demo scene it waits for.`);
    process.exitCode = 1;
  }
  // A shot of a frame still loading would be blank: it isn’t written, and the run fails.
  if (notDrawn.length) {
    console.log(`\nNot drawn in time: ${notDrawn.join(', ')}. Each kept its old shot.`);
    process.exitCode = 1;
  }
  await page.close();
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
}
