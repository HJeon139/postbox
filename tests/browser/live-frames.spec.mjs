// A running turn’s steps and its agent’s current step reach the page live, unstored, and a page that loads mid-turn
// draws them too (designs/architecture/live-progress.md, step 3): the server stores a step at a commit point (a new
// step of the agent’s own, a full buffer or the turn’s end), and a live field of the session while the turn runs only
// when another write of the session sets it (“Stopping”, “Waiting for you”), so the page draws them from the live
// frames, and at load from /api/state’s snapshot of the running turns.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { scriptedRoom } from './live-scripts.mjs';
import { synced } from './postbox.mjs';

const scripted = scriptedRoom(test, 'live-frames');
const { scripts, hold, at, room, go } = scripted;

test('the newest step, the agent’s current step and its ring show live, though unstored, and again after a reload mid-turn', async ({ page }) => {
  const t = room('Live frames', ['fixer']);
  scripts.set('fixer', async ({ emit, who }) => {
    emit({ kind: 'text', text: 'Running the tests.' });
    emit({ kind: 'tool_call', id: 'b0', name: 'Read', input: { file_path: 'package.json' }, final: true });
    emit({ kind: 'tool_result', id: 'b0', text: '{}' });
    emit({ kind: 'tool_call', id: 'b1', name: 'Bash', input: { command: 'npm test -- --grep live' }, final: true });
    await hold(who, 1);
    emit({ kind: 'tool_result', id: 'b1', text: '3 passing' });
    emit({ kind: 'text', text: ' Done.' });
  });
  await page.goto(`${scripted.app.origin}/#/t/${t.id}`);
  await synced(page, scripted.app);
  scripted.app.rt.sendMessage(t.id, { text: 'Run the tests.' });
  await expect.poll(() => at('fixer')).toBe(1);
  const se = arrange.sessionsIn(scripted.app.rt, t.id)[0];
  const step = page.locator('.live-steps li', { hasText: 'npm test -- --grep live' });
  const now = page.locator(`#agent-row-${se.id} .agent-state`);
  const ring = page.locator(`.rail pb-ring[data-session="${se.id}"] svg`).first();
  await expect(step, 'the newest command, live').toHaveCount(1);
  await expect(now, 'the agent’s current step, live').toContainText('npm test');
  await expect(ring, 'the ring, live').toHaveAttribute('aria-label', /Calling tools/);
  // Neither is stored yet: the step waits for a commit point, and the current step goes live only.
  const reply = scripted.app.store.items(t.id).find((i) => i.kind === 'agent');
  expect(reply?.activity?.steps?.some((s) => s.id === 'b1') ?? false, 'the newest step isn’t stored mid-call').toBe(false);
  expect(reply?.activity?.steps?.some((s) => s.id === 'b0') ?? false, 'the one before it is, at the commit point the newest made').toBe(true);
  expect(scripted.app.store.state.sessions[se.id].currentStep ?? '', 'the current step isn’t stored').not.toContain('npm test');
  // A reload mid-turn: the state’s snapshot of the running turn draws them again.
  await page.reload();
  await synced(page, scripted.app);
  await expect(step, 'the newest command after a reload').toHaveCount(1);
  await expect(now, 'the current step after a reload').toContainText('npm test');
  await expect(ring, 'the ring after a reload').toHaveAttribute('aria-label', /Calling tools/);
  go('fixer');
  await expect(page.locator(`[data-key="${reply?.id}"]`)).toContainText('Done.');
  await expect
    .poll(
      () =>
        scripted.app.store
          .items(t.id)
          .find((i) => i.kind === 'agent')
          ?.activity?.steps?.some((s) => s.id === 'b1'),
      { message: 'stored at the turn’s end' },
    )
    .toBe(true);
});

test('a conversation opened mid-turn draws the running step whole, then its end', async ({ page }) => {
  const t = room('Live frames reopen', ['linter']);
  const other = room('Elsewhere', ['bystander']);
  scripts.set('linter', async ({ emit, who }) => {
    emit({ kind: 'tool_call', id: 'r1', name: 'Bash', input: { command: 'npm run lint -- --fix' }, final: true });
    await hold(who, 1);
    emit({ kind: 'tool_result', id: 'r1', text: 'clean' });
    emit({ kind: 'text', text: 'Lint is clean.' });
  });
  // The page has another conversation open while the turn starts, so it holds nothing of this one.
  await page.goto(`${scripted.app.origin}/#/t/${other.id}`);
  await synced(page, scripted.app);
  scripted.app.rt.sendMessage(t.id, { text: 'Lint it.' });
  await expect.poll(() => at('linter')).toBe(1);
  // Opened now: a new stream, whose connect sends the running turn’s snapshot.
  await page.goto(`${scripted.app.origin}/#/t/${t.id}`);
  const step = page.locator('.live-steps li', { hasText: 'npm run lint -- --fix' });
  await expect(step, 'the running step, whole, from the snapshot').toHaveCount(1);
  go('linter');
  const reply = () => scripted.app.store.items(t.id).find((i) => i.kind === 'agent');
  await expect(page.locator(`[data-key="${reply()?.id}"]`)).toContainText('Lint is clean.');
  // Its last update, done, went live, and isn’t sent again at the commit point: a page that loaded the conversation
  // while its stream ran late (POSTBOX_STREAM_LAG) still applies it, so the finished record doesn’t read “running”.
  const stepState = () =>
    page.evaluate(
      ([threadId, id]) =>
        import('/app/js/client.mjs').then(
          ({ client }) => client.state.items[threadId]?.find((i) => i.id === id)?.activity?.steps?.find((st) => st.id === 'r1')?.state,
        ),
      [t.id, reply()?.id],
    );
  await expect.poll(stepState, { message: 'the step, done' }).toBe('done');
});
