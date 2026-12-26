// The Work view’s version-control list says which commits live only on this computer for over a day, and which
// commit is a branch’s head (#718). A real repository with no remote, and a commit the ledger dates three days ago,
// beside one it dates now. Every case runs at 1280 and at 375 px.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { SIZES } from './work-pane.mjs';

const DAY = 24 * 60 * 60 * 1000;
/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let conv;
let repo = '';
let checkout = '';

const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();

test.beforeAll(async () => {
  checkout = mkdtempSync(join(tmpdir(), 'pb-local-only-'));
  repo = join(checkout, 'main');
  mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'base');
  const worktree = join(checkout, 'builder');
  git('worktree', 'add', '-q', '-b', 'feat', worktree);
  repo = worktree;
  const subfolder = join(repo, 'subfolder');
  mkdirSync(subfolder);
  const shas = [];
  for (const name of ['old', 'new']) {
    writeFileSync(join(repo, `${name}.txt`), name);
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', `${name} commit`);
    shas.push(git('rev-parse', 'HEAD'));
  }
  const rewritten = git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit-tree', 'HEAD^{tree}', '-m', 'rewritten commit');
  app = await startPostbox('work-local-only');
  const { rt, store } = app;
  const project = Object.values(store.state.projects)[0];
  const persona = rt.createPersona({ handle: 'builder' });
  conv = rt.createThread({ projectId: project.id, title: 'Local only', personaIds: [persona.id] });
  const se = arrange.sessionsIn(rt, conv.id).find((x) => x.personaId === persona.id);
  const turn = { kind: 'turn', id: 'tu_local', handle: 'builder', sessionId: se.id, at: Date.now() };
  arrange.addWork(rt, conv.id, turn);
  const commit = (id, sha, message, at) => ({
    kind: 'commit', id, sha, branch: 'feat', cwd: repo, handle: 'builder', turnId: turn.id, at, message, files: [], added: 0, deleted: 0,
  }); // biome-ignore format: one record per line
  arrange.addWork(rt, conv.id, commit('wk_old', shas[0], 'old commit', Date.now() - 3 * DAY));
  arrange.addWork(rt, conv.id, { ...commit('wk_new', shas[1], 'new commit', Date.now()), cwd: subfolder });
  arrange.addWork(rt, conv.id, commit('wk_rewritten', rewritten, 'rewritten commit', Date.now() + 1));
  // A commit Git can’t read has unknown push state, however old it is.
  arrange.addWork(rt, conv.id, { ...commit('wk_gone', shas[1], 'gone commit', Date.now() - 3 * DAY), cwd: join(repo, 'no-such-folder'), branch: 'elsewhere' });
  arrange.addWork(rt, conv.id, { ...commit('wk_missing', 'f'.repeat(40), 'missing object', Date.now() - 3 * DAY), branch: 'elsewhere' });
  arrange.addWork(rt, conv.id, {
    ...commit('wk_host', shas[1], 'host commit', Date.now()),
    cwd: '/host/builder',
    worktree: '/host/builder',
    host: { id: 'host-test', name: 'Build host' },
  });
});
test.afterAll(async () => {
  await app?.stop();
  rmSync(checkout, { recursive: true, force: true });
});
failOnPageErrors(test);
test.use({ colorScheme: 'light' });

for (const size of SIZES) {
  test(`#718 an old unpushed commit says it’s only here, and the newest on a branch is newest recorded, at ${size.width} px`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(`${app.origin}/#/t/${conv.id}?work`);
    await synced(page, app);
    await page.getByRole('complementary', { name: 'Work' }).getByRole('button', { name: 'Full screen' }).click();
    const vcs = page.locator('.workpane.pane-full #work-vcs');
    const old = vcs.locator('li', { hasText: 'old commit' });
    const recent = vcs.locator('li', { hasText: 'new commit' });
    await expect(old.locator('.status-tag')).toHaveText('Not pushed, over a day old');
    await expect(recent.locator('.status-tag')).toHaveText('Not pushed');
    await expect(recent).toContainText('on feat (newest recorded)');
    await expect(recent).toContainText('Worktree ');
    await expect(recent).toContainText('/builder');
    await expect(recent).not.toContainText('/subfolder');
    await expect(old).not.toContainText('(newest recorded)');
    const rewritten = vcs.locator('li', { hasText: 'rewritten commit' });
    await expect(rewritten).toContainText('no longer on a branch');
    await expect(rewritten).not.toContainText('(newest recorded)');
    for (const name of ['gone commit', 'missing object']) {
      await expect(vcs.locator('li', { hasText: name }).locator('.status-tag')).toHaveText('Push state unknown');
    }
    const host = vcs.locator('li', { hasText: 'host commit' });
    await expect(host).toContainText('on feat (newest recorded)');
    await expect(host).toContainText('Worktree /host/builder');
    await expect(host.locator('.status-tag')).toHaveText('Push state unknown');
  });
}

test('#718 a commit git’s answer doesn’t hold yet says its push state is unknown', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${conv.id}`);
  await synced(page, app);
  const tag = await page.evaluate(async () => {
    const { vcsSection } = await import('/app/js/work-sections.mjs');
    // A cached answer read before the commit was recorded, so the row carries no `pushed`.
    const commit = { kind: 'commit', id: 'wk_later', sha: 'f'.repeat(40), handle: 'builder', at: Date.now(), message: 'later commit', files: [] };
    const s = { pages: { vcs: { total: 1 } }, window: () => ({ items: [commit], above: null, below: null }) };
    return vcsSection(s, { commits: {} }).querySelector('.status-tag')?.textContent;
  });
  expect(tag).toBe('Push state unknown');
});
