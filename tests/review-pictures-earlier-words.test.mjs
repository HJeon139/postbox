// What a reviewer is told of an earlier revision’s picture Postbox can’t give (#2877; designs/architecture/
// review-pictures.md, “Earlier revisions”): the next step, in words that fit who reads it and how many files it names.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import * as arrange from './arrange.mjs';
import { revisedRoom, textOf } from './review-pictures-revised-room.mjs';

const V1 = { id: 'viz', version: 1 };
/** A read_message in a turn of handle’s: its text. @param {any} f @param {string} handle @param {any} args */
const readIn = (f, handle, args) =>
  f.during(handle, async (/** @type {any} */ c) => {
    const out = await f.mcp(c, handle === 'beta' ? f.sb : f.sa, 'read_message', args);
    c.text('Read.');
    return textOf(out);
  });

test('#2877 a file no longer kept: a reviewer is told to ask its author, its author to show it again, and several are “them”', async () => {
  const f = await revisedRoom();
  arrange.setItem(f.rt, f.t.id, f.item().id, { pastFiles: [] });
  const KEPT = 'as a review keeps only the 8 files it replaced last';
  assert.match(
    await readIn(f, 'beta', { ...V1, pictures: ['chart.png'] }),
    new RegExp(`Revision 1’s chart\\.png can’t be had again, ${KEPT}; ask its author to show it again if you need it\\.$`),
  );
  assert.match(
    await readIn(f, 'beta', { ...V1, pictures: ['chart.png', 'old.png'] }),
    new RegExp(`Revision 1’s chart\\.png, old\\.png can’t be had again, ${KEPT}; ask its author to show them again if you need them\\.$`),
  );
  assert.match(
    await readIn(f, 'alpha', { ...V1, pictures: ['chart.png'] }),
    new RegExp(`Revision 1’s chart\\.png can’t be had again, ${KEPT}; show it again if you need it\\.$`),
    'its author isn’t told to ask itself',
  );
});

test('#2877 a turn that finds an asked-for file no longer kept says what to do next', () => {
  const taken = [{ itemId: 'it_1', revision: 1, carried: [], omitted: [], asked: true, past: true, lost: ['a.png', 'b.png'] }];
  const said = formatMessage({ kind: 'user', text: 'Go.', pictures: { as: 'files', readable: true, given: [], left: [], taken } }, () => null);
  assert.match(
    said,
    /No longer kept, as a review keeps only the 8 files it replaced last: a\.png, b\.png of revision 1 of review it_1, which your read_message asked for\. Ask its author to show them again if you need them\./,
  );
});

test('#2877 a picture whose file went while a read ran is returned if the review still keeps it, for an earlier revision, or shows it', async () => {
  const went = async (/** @type {any} */ args) => {
    const f = await revisedRoom();
    await readIn(f, 'beta', args);
    // The copy is there from the first read: this one finds it, and it goes before its bytes are checked again.
    const real = fs.promises.open;
    let opens = 0;
    // @ts-expect-error a stand-in that removes the copy as it’s opened to be checked
    fs.promises.open = async (/** @type {any} */ p, /** @type {any[]} */ ...a) => {
      if (String(p).includes('.typed/') && ++opens === 2) fs.rmSync(p, { force: true });
      return real(p, ...a);
    };
    syncBuiltinESMExports();
    try {
      return await readIn(f, 'beta', args);
    } finally {
      fs.promises.open = real;
      syncBuiltinESMExports();
    }
  };
  assert.match(
    await went({ ...V1, pictures: ['chart.png'] }),
    /went while this read ran: chart\.png\. read_message \{ id: "it_\w+", version: 1, pictures: \["chart\.png"\] \} returns it if the review still keeps it\./,
  );
  assert.match(
    await went({ id: 'viz', pictures: ['chart.png'] }),
    /went while this read ran: chart\.png\. read_message \{ id: "it_\w+" \} again returns it if the review still shows it\./,
  );
});
