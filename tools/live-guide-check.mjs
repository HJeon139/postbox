// Owner-run only: this spends two signed-in model turns. Never run by npm run check or CI (#2147).
// node tools/live-guide-check.mjs kiro-cli --model <model>
// node tools/live-guide-check.mjs antigravity-cli --model <model>
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { findAgy } from '../server/adapters/antigravity-cli.mjs';
import { findKiro } from '../server/adapters/kiro-cli-models.mjs';
import { checkLiveGuide } from './conformance/live-guide.mjs';
import { stopOnSignal } from './conformance/live-stop.mjs';
import { cliVersion } from './conformance/run.mjs';
import { openRoom } from './harness/room.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { model: { type: 'string' }, live: { type: 'boolean' } } });
const harness = positionals[0];
if (positionals.length !== 1 || !['kiro-cli', 'antigravity-cli'].includes(harness) || !values.model) {
  console.error(
    'Choose kiro-cli or antigravity-cli and a signed-in model: node tools/live-guide-check.mjs <backend> --model <model>. This spends two model turns.',
  );
  process.exit(2);
}
const info = harness === 'kiro-cli' ? { name: 'Kiro', model: values.model, record: 'POSTBOX_KIRO_RECORD' } : undefined;
const bin = harness === 'kiro-cli' ? findKiro() : findAgy();
const version = await cliVersion(bin);
if (!version) throw new Error(`${harness} could not report its version.`);
console.log(`${harness}: ${version}; model ${values.model}`);
const dir = await mkdtemp(join(tmpdir(), 'postbox-guide-check-'));
const port = await new Promise((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = /** @type {import('node:net').AddressInfo} */ (server.address());
    server.close(() => resolve(address.port));
  });
});
let room;
let opening;
let closing;
const close = () => {
  closing ??= (async () => {
    const opened = await opening?.catch(() => null);
    await (room ?? opened)?.close();
    await rm(dir, { recursive: true, force: true });
  })();
  return closing;
};
const removeStop = stopOnSignal(process, close);
try {
  opening = openRoom({ harness: /** @type {'kiro-cli'|'antigravity-cli'} */ (harness), model: values.model, port: /** @type {number} */ (port), dir, info });
  room = await opening;
  const result = await checkLiveGuide(room);
  console.log(`${result.ok ? 'OBSERVED' : 'INCONCLUSIVE'}: ${result.detail}`);
  process.exitCode = result.ok ? 0 : 2;
} finally {
  removeStop();
  await close();
}
