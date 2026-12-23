// Temporary diagnostic: measures how long a small write and fsync take on this machine while the browser specs run,
// as Postbox's review journal does, and logs every one over 100 ms, with the kernel's dirty and writeback memory.
import { appendFileSync, closeSync, fsyncSync, mkdtempSync, openSync, readFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2];
const dir = mkdtempSync(join(tmpdir(), 'fsync-probe-'));
const buf = Buffer.alloc(4096, 120);
const mem = () => {
  const m = readFileSync('/proc/meminfo', 'utf8');
  const get = (k) => m.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'))?.[1];
  return `dirty=${get('Dirty')}kB writeback=${get('Writeback')}kB load=${readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(',')}`;
};
let n = 0;
let max = 0;
for (;;) {
  const t0 = performance.now();
  const fd = openSync(join(dir, `f${n % 50}`), 'w');
  writeSync(fd, buf);
  fsyncSync(fd);
  closeSync(fd);
  const ms = performance.now() - t0;
  max = Math.max(max, ms);
  if (ms > 100 || n % 50 === 0)
    appendFileSync(out, `${new Date().toISOString()} ${ms > 100 ? 'SLOW' : 'tick'} fsync=${ms.toFixed(0)}ms max=${max.toFixed(0)}ms ${mem()}\n`);
  n++;
  await new Promise((r) => setTimeout(r, 100));
}
