// startPostbox’s stop() (postbox.mjs) puts back the demo’s speed setting, which is the whole worker’s: left at a tenth,
// it ended a later spec file’s summary turn before the page could be checked for “Summary requested…”.
// lint-allow-file page-errors: it opens no page

import { expect, test } from '@playwright/test';
import { client } from '../../tools/demo-client.mjs';
import { startPostbox } from './postbox.mjs';

test('a demo speed set on one spec file’s Postbox is put back as it stops', async () => {
  const before = process.env.POSTBOX_MOCK_SPEED;
  const app = await startPostbox('demo-speed');
  try {
    await client(app.origin).call('/api/demo/speed', { speed: 0.1 });
    expect(process.env.POSTBOX_MOCK_SPEED, 'it’s the whole worker’s').toBe('0.1');
  } finally {
    await app.stop();
  }
  expect(process.env.POSTBOX_MOCK_SPEED, 'put back').toBe(before);
});
