// The laptop’s connection to one remote host (#120): the system `ssh`, started from an argument array with fixed
// options and a fixed remote command, carrying shared/remote-protocol.mjs’s JSON lines over its stdio to the host’s
// daemon (designs/architecture/remote-hosts.md, “The SSH connection” and “Security”). The daemon’s token goes in
// hello, on stdin, never as an argument, which other local users could read from the process list.
//
// This module is the connection’s one entry point; its parts are beside it: ssh-args.mjs (the arguments and the remote
// command), ssh-failures.mjs, ssh-connection.mjs and ssh-reconnect.mjs.

export { helloSettings, remoteCommand, sshArgs } from './ssh-args.mjs';
export { createSshConnection, WELCOME_TIMEOUT } from './ssh-connection.mjs';
export { classifyExit, FAILURE_KINDS, failure, retries, SshFailure } from './ssh-failures.mjs';
export { BACKOFF, backoffDelay, createReconnector } from './ssh-reconnect.mjs';

/** @typedef {import('./ssh-failures.mjs').FailureKind} FailureKind */
/** @typedef {import('./ssh-connection.mjs').SshChild} SshChild */
/** @typedef {import('./ssh-connection.mjs').SpawnLike} SpawnLike */
