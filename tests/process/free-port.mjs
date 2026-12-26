// A free port for a process test that starts a server.

import { randomInt } from 'node:crypto';
import { portFree } from '../../tools/uat/postbox.mjs';

/** A free port above 47000, away from the ports the other process tests pick. */
export async function freeHighPort() {
  for (let i = 0; i < 100; i++) {
    const port = randomInt(47001, 60001);
    if (await portFree(port)) return port;
  }
  throw new Error('No free port between 47001 and 60000 after 100 tries.');
}
