// The daemon’s entry point (#120), run by the `host` launcher with `attach`, `serve` or `token`
// (designs/architecture/remote-hosts.md, “The daemon” and “Locks on the host”). The command line is fixed, and
// everything else arrives as JSON lines on stdin, so the login shell never parses a prompt, a path or a setting.

import { main } from './daemon.mjs';

main({ argv: process.argv.slice(2) }).then(
  (code) => process.exit(code),
  (e) => {
    process.stderr.write(`postbox host: ${e.stack ?? e.message}\n`);
    process.exit(70);
  },
);
