// A turn’s runner on a remote host (#120; designs/architecture/remote-hosts.md, “A turn doesn’t depend on anything
// staying connected”): `<node> runner.mjs <turn>`, which runs the harness and records how it ended, needing nothing
// else to stay up. Stop signals the runner’s process group, so the runner ignores SIGINT, SIGTERM and SIGHUP to outlive
// the harness; on SIGINT or SIGTERM it also closes a held stdin, the first step in stopping a stdio JSON-RPC server.
//
// The daemon starts runners and talks to them through runner-client.mjs; the runner itself is runner-turn.mjs, and its
// side of the socket runner-serve.mjs.

import { realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FILE_MODE, TURN_FILES } from '../../../shared/remote-protocol.mjs';
import { paths } from './paths.mjs';
import { Refusal, runTurn } from './runner-turn.mjs';

export { askRunner, launchRunner, logindFacts, sendStdin } from './runner-client.mjs';
export { runTurn } from './runner-turn.mjs';

/** @typedef {import('./runner-client.mjs').LogindFacts} LogindFacts */

// ── As a program ────────────────────────────────────────────────────────────────────

const isMain = (() => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  // Ignored from the start: the daemon’s Stop reaches the harness through the group, and the runner records it.
  for (const sig of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) process.on(sig, () => {});
  runTurn(process.argv[2] ?? '').then(
    () => process.exit(0),
    (e) => {
      if (!(e instanceof Refusal)) {
        // Not a refusal, so not in err.log yet: a bad turn ID, or a fault after the harness started.
        try {
          const dir = paths().turn(process.argv[2] ?? '');
          writeFileSync(`${dir}/${TURN_FILES.err}`, `postbox runner: ${e?.message ?? e}\n`, { flag: 'a', mode: FILE_MODE });
        } catch {}
      }
      process.exit(1);
    },
  );
}
