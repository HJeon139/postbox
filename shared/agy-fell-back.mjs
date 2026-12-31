// The line agy writes to stderr when it can’t run Auto, as on a host that restricts unprivileged user namespaces
// (#2888): `Print mode: --mode auto is unavailable (…), continuing in the default mode`. Shared, since a host sends it
// to the laptop (server/remote/host/agy-error-line.mjs) and the adapter reads it (server/adapters/agy-refusals.mjs).

export const FELL_BACK = /--mode auto is unavailable[^\n]*continuing in the default mode/i;

/** The first line of a log that says so, or null. @param {string} text */
export const fellBackLine = (text) => text.split('\n').find((l) => FELL_BACK.test(l)) ?? null;
