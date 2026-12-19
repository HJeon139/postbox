// The protocol tests’ cases for asking a host’s harnesses about their sign-in (#1608): `signins` and its answer,
// `signed`, and which account each uses (#2484): `accounts` and `accounted`, as remote-protocol-cases.mjs gives every
// other type’s. tests/remote-protocol.test.mjs merges the two.

const FP = 'a'.repeat(64);

export const SIGNIN_CASES = {
  'postbox-to-daemon': {
    signins: {
      ok: {},
      bad: [[{ harness: 'claude-code' }, /“harness” isn’t a field of signins/]],
    },
    accounts: {
      ok: { salt: FP },
      bad: [
        [{ salt: FP, harness: 'codex' }, /“harness” isn’t a field of accounts/],
        [{}, /accounts needs “salt”/],
        [{ salt: 'short' }, /accounts\.salt must be 64 hex digits/],
      ],
    },
  },
  'daemon-to-postbox': {
    signed: {
      ok: {
        harnesses: [
          { name: 'claude-code', state: 'signed-in', method: 'claude.ai', expiresAt: 1_764_987_734_007 },
          { name: 'kiro-cli', state: 'signed-in', method: 'BuilderId' },
          { name: 'codex', state: 'signed-out' },
        ],
      },
      bad: [
        [{ harnesses: [{ name: 'codex', state: 'maybe' }] }, /signed\.harnesses\[0\]\.state must be one of signed-in, signed-out, unknown/],
        [{ harnesses: [{ name: 'mock', state: 'unknown' }] }, /signed\.harnesses\[0\]\.name must be one of/],
        // The method is a short name: an email or a path from the command’s output never crosses in it.
        [{ harnesses: [{ name: 'claude-code', state: 'signed-in', method: 'robin@example.com' }] }, /signed\.harnesses\[0\]\.method must be an ID/],
        [{ harnesses: [{ name: 'claude-code', state: 'signed-in', email: 'robin@example.com' }] }, /“email” isn’t a field of signed\.harnesses\[0\]/],
        [{ harnesses: [{ name: 'claude-code', state: 'signed-in', expiresAt: '2026-12-06T02:42:14.007Z' }] }, /signed\.harnesses\[0\]\.expiresAt must be/],
        [
          {
            harnesses: [
              { name: 'codex', state: 'unknown' },
              { name: 'codex', state: 'unknown' },
            ],
          },
          /twice/,
        ],
        [{ harnesses: [{}, {}, {}, {}, {}] }, /signed\.harnesses has 5 entries; the limit is 4/],
      ],
    },
    accounted: {
      ok: {
        harnesses: [
          { name: 'claude-code', account: FP },
          { name: 'codex', account: null },
        ],
      },
      bad: [
        // Only a fingerprint crosses: never the email or organization the harness gave.
        [{ harnesses: [{ name: 'claude-code', account: 'robin@example.com' }] }, /accounted\.harnesses\[0\]\.account must be a fingerprint or null/],
        [{ harnesses: [{ name: 'claude-code', account: FP, email: 'robin@example.com' }] }, /“email” isn’t a field of accounted\.harnesses\[0\]/],
        [{ harnesses: [{ name: 'codex' }] }, /accounted\.harnesses\[0\] needs “account”/],
        [{ harnesses: [{ name: 'mock', account: null }] }, /accounted\.harnesses\[0\]\.name must be one of/],
        [
          {
            harnesses: [
              { name: 'codex', account: null },
              { name: 'codex', account: FP },
            ],
          },
          /twice/,
        ],
      ],
    },
  },
};
