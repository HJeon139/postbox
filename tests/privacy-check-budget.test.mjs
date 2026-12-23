// The privacy checker’s time on long input with no address in it: a regex that backtracks on repeated text would
// spend seconds there. Moved from fixtures-privacy.test.mjs, which is at its size ceiling.
import { test } from 'node:test';
import { checkContentPrivacy } from '../tools/privacy-check.mjs';
import { assertLinear } from './growth.mjs';

test('privacy checker reads 200 KB with no address in linear time, whatever it repeats', async () => {
  // How its time grows, not a limit in ms (#2607): a wall clock also counts the time a loaded machine gives other
  // processes, and failed this at 127 ms on a few ms of work (#1251). A regex that backtracks spends seconds.
  for (const unit of ['a', '.', '-', '/', '\\', '1', '_', 'a.', 'a-', '-a']) {
    const read = (/** @type {number} */ bytes) => {
      const text = unit.repeat(bytes / unit.length);
      return () => checkContentPrivacy(text);
    };
    await assertLinear(`${JSON.stringify(unit)} repeated`, read, 20_000);
  }
});
