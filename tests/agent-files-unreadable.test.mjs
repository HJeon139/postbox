// A file an agent names that Postbox can’t read, or can’t store (#732): the agent hears what failed and its code, in
// Postbox’s words, never Node’s message, which names the file’s place on this computer.

import assert from 'node:assert/strict';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './review-files-fixture.mjs';

const asRoot = process.getuid?.() === 0; // root reads a file at mode 000, and writes in a read-only folder

test('#732: show_app’s codePath at mode 000 is refused by its code, not with the file’s place on this computer', { skip: asRoot }, async (t) => {
  const f = await setup();
  const file = join(f.folder, 'app.html');
  await writeFile(file, '<p>x</p>');
  await chmod(file, 0o000);
  t.after(() => chmod(file, 0o600));
  const r = await f.call('show_app', { id: 'x', title: 'X', codePath: 'app.html' });
  assert.equal(r.isError, true, r.text);
  assert.ok(!r.text.includes(f.root), `no path of this computer: ${r.text}`);
  assert.equal(r.text, 'Postbox couldn’t open app.html (codePath): EACCES. Check that you can read it, then send it again.');
  assert.equal(f.rt.s.apps.x, undefined, 'nothing was shown');
});

test('#732: write_asset’s path at mode 000 is refused by its code, not with the file’s place on this computer', { skip: asRoot }, async (t) => {
  const f = await setup();
  const file = join(f.folder, 'notes.md');
  await writeFile(file, '# notes');
  await chmod(file, 0o000);
  t.after(() => chmod(file, 0o600));
  const r = await f.call('write_asset', { name: 'notes.md', path: 'notes.md' });
  assert.equal(r.isError, true, r.text);
  assert.ok(!r.text.includes(f.root), `no path of this computer: ${r.text}`);
  assert.match(r.text, /^Postbox couldn’t open notes\.md \(path\): EACCES\./);
});

test('#732: show_app’s data files that can’t be stored are refused by their code, not with the data folder’s place', { skip: asRoot }, async (t) => {
  const f = await setup();
  await writeFile(join(f.folder, 'app.html'), '<p>x</p>');
  await writeFile(join(f.folder, 'rows.csv'), 'a,b');
  const blobs = join(f.root, 'blobs');
  await mkdir(blobs, { recursive: true });
  await chmod(blobs, 0o500);
  t.after(() => chmod(blobs, 0o700));
  const r = await f.call('show_app', { id: 'x', title: 'X', codePath: 'app.html', files: [{ path: 'rows.csv' }] });
  assert.equal(r.isError, true, r.text);
  assert.ok(!r.text.includes(f.root), `no path of this computer: ${r.text}`);
  assert.equal(
    r.text,
    'Postbox couldn’t store the app’s data files in its data folder: EACCES. Nothing was shown; try again once the person has checked that folder.',
  );
  assert.equal(f.rt.s.apps.x, undefined, 'nothing was shown');
});
