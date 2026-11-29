// #211: kit controls work in a real sandbox, with the same rendered check as an agent’s app.
import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

const APP = `<main style="padding:12px">
<h2>A toy queue drains in three steps</h2>
<style>
.toy-jobs {display:flex;gap:6px;min-height:20px}
.toy-job {width:24px;height:20px;background:var(--s1);border-radius:4px}
</style>
<div class="toy-jobs" aria-hidden="true"></div><p id="figure">3 waiting</p>
<div id="scrubber"></div>
<div id="stepper"></div>
</main>
<script>
const steps = [
  { label: 'Ready', caption: 'Three jobs are waiting.' },
  { label: 'Running', caption: 'One job has finished.' },
  { label: 'Done', caption: 'All jobs have finished.' },
];
postbox.ready.then(() => {
  const scrubbing = postbox.ui.scrubber(document.getElementById('scrubber'), {
    label: 'Queue playback', steps, initial: 1, intervalMs: 1000,
    onChange(index) {
      const waiting = [3, 2, 0][index];
      document.getElementById('figure').textContent = waiting + ' waiting';
      document.querySelector('.toy-jobs').replaceChildren(...Array.from({ length: waiting }, () => {
        const job = document.createElement('span');
        job.className = 'toy-job';
        return job;
      }));
    },
  });
  postbox.ui.stepper(document.getElementById('stepper'), {
    label: 'Queue stages', steps, initial: 1,
    onChange(index) { scrubbing.setIndex(index); },
  });
});
</script>`;

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('kit-explorables');
  arrange.withAdapter(app.rt, { name: 'mock', async deliver() {} });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

async function openControls(page, id, width, colorScheme, code = APP) {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme, reducedMotion: 'no-preference' });
  const { rt, store } = app;
  const thread = rt.createThread({
    projectId: Object.values(store.state.projects)[0].id,
    title: id,
    personaIds: [arrange.persona(rt, 'researcher').id],
  });
  const shown = rt.toolsFor(arrange.agentIn(rt, thread.id).id).show_app({ id, title: 'Queue stages', code });
  expect(shown.ok, shown.message).toBe(true);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const check = () => store.state.apps[id].check;
  await expect.poll(() => check().status, { timeout: 15_000 }).not.toBe('pending');
  expect(check().status, JSON.stringify(check().problems)).toBe('passed');
  const iframe = page.locator('iframe.app-iframe');
  const frame = page.frameLocator('iframe.app-iframe');
  const heading = await frame.getByRole('heading', { name: 'A toy queue drains in three steps' }).boundingBox();
  if (!heading) throw new Error('The queue heading has no bounding box.');
  await page.mouse.move(heading.x + heading.width / 2, heading.y + heading.height / 2);
  await expect(iframe).toHaveClass(/\blive\b/);
  await expect(frame.locator('html')).toHaveAttribute('data-theme', colorScheme);
  return frame;
}

for (const [width, theme] of [
  [1280, 'dark'],
  [375, 'light'],
]) {
  test(`#211 works with captions and keyboard at ${width}px in ${theme}`, async ({ page }) => {
    const frame = await openControls(page, `explorables-${theme}`, width, theme);
    const range = frame.getByRole('slider', { name: 'Queue playback' });
    await expect(range).toHaveAttribute('aria-valuetext', 'Running');
    await expect(frame.locator('#figure')).toHaveText('2 waiting');
    await expect(frame.locator('#scrubber')).toContainText('One job has finished.');
    await range.press('End');
    await expect(frame.locator('#figure')).toHaveText('0 waiting');
    await expect(frame.locator('#scrubber')).toContainText('All jobs have finished.');
    const stage = frame.getByRole('group', { name: 'Queue stages' });
    await expect(stage.getByRole('button', { name: 'Running' })).toHaveAttribute('aria-current', 'step');
    await stage.getByRole('button', { name: 'Next' }).press('Enter');
    await expect(stage.getByRole('button', { name: 'Done' })).toHaveAttribute('aria-current', 'step');
    await expect(stage.getByRole('button', { name: 'Next' })).toHaveAttribute('aria-disabled', 'true');
    await stage.getByRole('button', { name: 'Ready' }).click();
    await expect(frame.locator('#figure')).toHaveText('3 waiting');
  });
}

test('#211 reduced motion keeps manual scrubbing available and stops playback', async ({ page }) => {
  const frame = await openControls(page, 'explorables-motion', 1280, 'dark');
  await page.clock.install();
  const range = frame.getByRole('slider', { name: 'Queue playback' });
  await range.press('Home');
  await frame.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(frame.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(frame.getByRole('button', { name: 'Play', exact: true })).toBeHidden();
  await expect(frame.getByRole('button', { name: 'Pause', exact: true })).toBeHidden();
  await page.clock.runFor(3000);
  await expect(range).toHaveValue('0');
  await expect(frame.locator('#figure')).toHaveText('3 waiting');
  await range.press('ArrowRight');
  await expect(frame.locator('#figure')).toHaveText('2 waiting');
});

test('#211 mounting again on the same host replaces the control', async ({ page }) => {
  const code = APP.replace(
    '  postbox.ui.stepper(',
    "  postbox.ui.scrubber(document.getElementById('scrubber'), { label: 'Queue playback', steps });\n  postbox.ui.stepper(",
  );
  const frame = await openControls(page, 'explorables-remount', 1280, 'dark', code);
  await expect(frame.getByRole('slider', { name: 'Queue playback' })).toHaveCount(1);
});

test('#211 playback starts only on request, stops at the last stage and can pause', async ({ page }) => {
  const frame = await openControls(page, 'explorables-playback', 1280, 'dark');
  const range = frame.getByRole('slider', { name: 'Queue playback' });
  await expect(range).toHaveValue('1');
  await frame.getByRole('button', { name: 'Play', exact: true }).press('Enter');
  await expect(frame.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(range).toHaveValue('2');
  await expect(frame.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await frame.getByRole('button', { name: 'Play', exact: true }).press('Enter');
  await expect(range).toHaveValue('0');
  await frame.getByRole('button', { name: 'Pause', exact: true }).press('Enter');
  await expect(frame.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

test('#211 replay stays paused when the app redirects back to the last stage', async ({ page }) => {
  const code = APP.replace('const waiting = [3, 2, 0][index];', 'if (index === 0) { scrubbing.setIndex(2); return; } const waiting = [3, 2, 0][index];');
  const frame = await openControls(page, 'explorables-redirect', 1280, 'dark', code);
  const range = frame.getByRole('slider', { name: 'Queue playback' });
  await range.press('End');
  await expect(range).toHaveValue('2');
  await frame.getByRole('button', { name: 'Play', exact: true }).press('Enter');
  await expect(frame.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(range).toHaveValue('2');
});

test('#211 playback pauses without another tick when a callback restores the previous step', async ({ page }) => {
  const code = APP.replaceAll('initial: 1', 'initial: 0')
    .replace('<div id="scrubber"></div>', '<p id="attempts">0</p><div id="scrubber"></div>')
    .replace(
      'const waiting = [3, 2, 0][index];',
      "if (index === 1) { const attempts = document.getElementById('attempts'); attempts.textContent = Number(attempts.textContent) + 1; scrubbing.setIndex(0); return; } const waiting = [3, 2, 0][index];",
    );
  const frame = await openControls(page, 'explorables-no-progress', 1280, 'dark', code);
  await page.clock.install();
  const range = frame.getByRole('slider', { name: 'Queue playback' });
  const play = frame.getByRole('button', { name: 'Play', exact: true });
  const attempts = frame.locator('#attempts');

  await expect(range).toHaveValue('0');
  await expect(attempts).toHaveText('0');
  await play.press('Enter');
  await expect(frame.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.clock.runFor(1000);
  await expect(attempts).toHaveText('1');
  await expect.soft(play).toBeVisible({ timeout: 1000 });
  await expect(range).toHaveValue('0');
  await page.clock.runFor(3000);
  await expect(attempts).toHaveText('1', { timeout: 1000 });
});
