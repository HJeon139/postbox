// Where a release of Postbox has to come from, and whom Postbox believes about it. These are constants on purpose: no
// setting, flag, environment variable, message or tool reads or changes them (designs/architecture/live-update.md,
// “Looking for a release”). Tests pass their own as arguments.

import { createPublicKey, X509Certificate } from 'node:crypto';

const REPOSITORY = 'https://github.com/HJeon139/postbox';

/** What the certificate of a release’s run says, by Fulcio’s field numbers (its list of OIDs). */
export const POSTBOX_RELEASE = {
  8: 'https://token.actions.githubusercontent.com', // who vouched for the run: GitHub Actions
  9: `${REPOSITORY}/.github/workflows/release.yml@refs/heads/main`, // the workflow that signed
  11: 'github-hosted', // the machine it ran on
  12: REPOSITORY,
  14: 'refs/heads/main',
  15: '1428077427', // the repository’s number, which a new one under the same name wouldn’t have
};

/**
 * Sigstore’s public keys, from its trusted_root.json (github.com/sigstore/root-signing, read on 1 January 2027): the
 * intermediate certificate of fulcio.sigstore.dev, valid to 5 October 2031, and the key of rekor.sigstore.dev.
 * @type {import('./signed-statement.mjs').Trust}
 */
export const SIGSTORE = {
  authority: new X509Certificate(
    Buffer.from(
      'MIICGjCCAaGgAwIBAgIUALnViVfnU0brJasmRkHrn/UnfaQwCgYIKoZIzj0EAwMwKjEVMBMGA1UEChMMc2lnc3RvcmUuZGV2MREwDwYDVQQDEwhzaWdzdG9yZTAeFw0yMjA0MTMyMDA2MTVaFw0zMTEwMDUxMzU2NThaMDcxFTATBgNVBAoTDHNpZ3N0b3JlLmRldjEeMBwGA1UEAxMVc2lnc3RvcmUtaW50ZXJtZWRpYXRlMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAE8RVS/ysH+NOvuDZyPIZtilgUF9NlarYpAd9HP1vBBH1U5CV77LSS7s0ZiH4nE7Hv7ptS6LvvR/STk798LVgMzLlJ4HeIfF3tHSaexLcYpSASr1kS0N/RgBJz/9jWCiXno3sweTAOBgNVHQ8BAf8EBAMCAQYwEwYDVR0lBAwwCgYIKwYBBQUHAwMwEgYDVR0TAQH/BAgwBgEB/wIBADAdBgNVHQ4EFgQU39Ppz1YkEZb5qNjpKFWixi4YZD8wHwYDVR0jBBgwFoAUWMAeX5FFpWapesyQoZMi0CrFxfowCgYIKoZIzj0EAwMDZwAwZAIwPCsQK4DYiZYDPIaDi5HFKnfxXx6ASSVmERfsynYBiX2X6SJRnZU84/9DZdnFvvxmAjBOt6QpBlc4J/0DxvkTCqpclvziL6BCCPnjdlIB3Pu3BxsPmygUY7Ii2zbdCdliiow=',
      'base64',
    ),
  ),
  log: createPublicKey({
    key: Buffer.from('MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2G2Y+2tabdTV5BcGiBIx0a9fAFwrkBbmLSGtks4L3qX6yYY0zufBnhC8Ur/iy55GhWP/9A/bY2LhC30M9+RYtw==', 'base64'),
    format: 'der',
    type: 'spki',
  }),
};

/**
 * Where releases are: GitHub, and where it sends their files.
 * @typedef {{ protocol: string, hosts: string[], statement: string, packageOf: (release: import('./release.mjs').Release) => string }} Source
 */
/** @type {Source} */
export const RELEASES = {
  protocol: 'https:',
  hosts: ['github.com', 'release-assets.githubusercontent.com'],
  statement: `${REPOSITORY}/releases/latest/download/postbox.sigstore.json`,
  packageOf: ({ version, file }) => `${REPOSITORY}/releases/download/v${version}/${file}`,
};
