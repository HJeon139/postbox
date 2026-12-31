// The line agy writes to stderr when it can’t run Auto, as on a host that restricts unprivileged user namespaces
// (#2888): `warning: --mode auto is not available: …; continuing in the default mode.` (agy 1.6.6). Its own log file,
// which Postbox doesn’t read, words it `--mode auto is unavailable (…), continuing in the default mode`, so both count.
// Shared, since a host sends it to the laptop (server/remote/host/agy-error-line.mjs) and the adapter reads it
// (server/adapters/agy-fell-back.mjs).

export const FELL_BACK = /--mode auto is (?:not available|unavailable)[^\n]*continuing in the default mode/i;

/** The first line of a log that says so, or null. @param {string} text */
export const fellBackLine = (text) => text.split('\n').find((l) => FELL_BACK.test(l)) ?? null;
