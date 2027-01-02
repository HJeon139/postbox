// What proves that a release is this repository’s own (server/update/release.mjs, server/update/signed-statement.mjs;
// designs/architecture/live-update.md, “What proves a download is ours”). Keys made here stand in for Sigstore’s, and
// one real statement, of the GitHub CLI’s v2.108.0, is checked with the real ones.

import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isPackageOf, readRelease } from '../server/update/release.mjs';
import { SIGSTORE } from '../server/update/release-source.mjs';
import { signedStatement } from '../server/update/signed-statement.mjs';
import { AT, extension, fulcio, PACKAGE, STATEMENT, signer, text } from './release-signing-fixture.mjs';

const { trust, statement } = signer();
const read = (/** @type {any} */ bundle, keys = trust) => readRelease(JSON.stringify(bundle), { trust: keys });
const refused = (/** @type {any} */ bundle, /** @type {RegExp} */ why, keys = trust) =>
  assert.throws(
    () => read(bundle, keys),
    (/** @type {any} */ e) => e.code === 'UNVERIFIED' && why.test(e.message),
  );
const entryOf = (/** @type {any} */ bundle) => bundle.verificationMaterial.tlogEntries[0];
const subject = (/** @type {any} */ s) => ({ ...STATEMENT, subject: [{ ...STATEMENT.subject[0], ...s }] });

test('a release this repository’s workflow signed gives its version, data format and digest', () => {
  assert.deepEqual(read(statement()), { version: '5.93.0', format: 5, file: 'postbox-5.93.0-format5.tgz', sha256: STATEMENT.subject[0].digest.sha256 });
});

test('only the signed bytes are the release’s package', () => {
  const release = read(statement());
  assert.equal(isPackageOf(release, PACKAGE), true);
  assert.equal(isPackageOf(release, Buffer.concat([PACKAGE, Buffer.from(' ')])), false);
});

const REAL = readFileSync(new URL('./fixtures/release/github-cli-2.108.0.sigstore.json', import.meta.url), 'utf8');
const GITHUB_CLI = {
  9: 'https://github.com/cli/cli/.github/workflows/deployment.yml@refs/heads/trunk',
  12: 'https://github.com/cli/cli',
  14: 'refs/heads/trunk',
  15: '212613049',
};

test('a real statement from GitHub passes with Sigstore’s real keys', () => {
  const said = signedStatement(REAL, { trust: SIGSTORE, from: GITHUB_CLI });
  assert.equal(said.subject.length, 21);
  assert.ok(said.subject.some((/** @type {any} */ s) => s.name === 'gh_2.108.0_macOS_arm64.zip'));
});

test('another repository’s real statement isn’t a Postbox release', () => {
  assert.throws(() => readRelease(REAL), { code: 'UNVERIFIED', message: /names another/ });
});

test('keys made elsewhere don’t pass as Sigstore’s', () => {
  refused(statement(), /authority/, SIGSTORE);
});

test('a certificate the authority didn’t sign is refused', () => {
  refused(statement({ by: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey }), /authority/);
  refused(statement({ issuer: 'another' }), /authority/);
});

test('a certificate that could issue others is refused', () => {
  refused(statement({ isCa: true }), /authority/);
});

for (const [field, value, what] of /** @type {[number, string, string][]} */ ([
  [8, 'https://example.com', 'another sign-in than GitHub Actions'],
  [9, 'https://github.com/HJeon139/postbox/.github/workflows/other.yml@refs/heads/main', 'another workflow'],
  [9, 'https://github.com/HJeon139/postbox/.github/workflows/release.yml@refs/heads/mine', 'the release workflow on a branch'],
  [11, 'self-hosted', 'a machine that isn’t GitHub’s own'],
  [12, 'https://github.com/other/postbox', 'a fork'],
  [14, 'refs/heads/mine', 'another branch'],
  [15, '1', 'a new repository under the same name'],
]))
  test(`a statement from ${what} is refused`, () => refused(statement({ fields: { [field]: value } }), /names another/));

test('a certificate that gives a field twice is refused', () => {
  refused(statement({ extensions: [extension(fulcio(9), text('another'))] }), /twice/);
});

test('a field counts only under its own number, and only as text', () => {
  assert.equal(read(statement({ extensions: [extension(`${fulcio(1)}09`, text('another'))] })).version, '5.93.0');
  const elsewhere = '2a864886f70d01010109'; // another’s identifier, as long as Fulcio’s and with the same end
  assert.equal(read(statement({ extensions: [extension(elsewhere, text('another'))] })).version, '5.93.0');
  const field9 = 'https://github.com/HJeon139/postbox/.github/workflows/release.yml@refs/heads/main';
  refused(statement({ fields: { 9: text(field9, 0x04) } }), /names another/);
});

test('a statement the log took when its certificate wasn’t valid is refused', () => {
  const day = 24 * 60 * 60_000;
  refused(statement({ at: AT + day }), /wasn’t valid/);
  refused(statement({ at: AT - day }), /wasn’t valid/);
  refused(statement({ at: AT + 500 * day, to: AT + 600 * day }), /wasn’t valid/);
});

test('a log entry that was changed is refused', () => {
  const b = statement();
  entryOf(b).integratedTime = String(Number(entryOf(b).integratedTime) + 1);
  refused(b, /log/);
});

test('a log entry made for another statement is refused', () => {
  const b = statement();
  entryOf(b).canonicalizedBody = entryOf(statement()).canonicalizedBody;
  refused(b, /log/);
  refused(statement({ entry: (body) => (body.spec.payloadHash.value = '0'.repeat(64)) }), /another statement/);
  refused(statement({ entry: (body) => (body.spec.signatures[0].signature = 'AAAA') }), /another statement/);
  const other = JSON.parse(Buffer.from(entryOf(statement()).canonicalizedBody, 'base64').toString()).spec.signatures[0].verifier;
  refused(statement({ entry: (body) => (body.spec.signatures[0].verifier = other) }), /another statement/);
});

test('a log entry of another kind is refused', () => {
  refused(statement({ entry: (body) => (body.kind = 'hashedrekord') }), /another statement/);
  refused(statement({ entry: (body) => (body.apiVersion = '0.0.2') }), /another statement/);
  refused(statement({ entry: (body) => (body.spec.payloadHash.algorithm = 'sha512') }), /another statement/);
  refused(statement({ entry: (body) => body.spec.signatures.push(body.spec.signatures[0]) }), /another statement/);
});

test('a statement with no log entry, or two, is refused', () => {
  const b = statement();
  refused({ ...b, verificationMaterial: { ...b.verificationMaterial, tlogEntries: [] } }, /one log entry/);
  refused({ ...b, verificationMaterial: { ...b.verificationMaterial, tlogEntries: [entryOf(b), entryOf(b)] } }, /one log entry/);
});

test('a statement with a second signature is refused', () => {
  const b = statement();
  b.dsseEnvelope.signatures.push(b.dsseEnvelope.signatures[0]);
  refused(b, /one signature/);
});

const other = statement();
test('a statement its certificate’s key didn’t sign is refused, even when the log has it', () => {
  const b = statement({ entry: (body) => (body.spec.signatures[0].signature = other.dsseEnvelope.signatures[0].sig) });
  b.dsseEnvelope.signatures = other.dsseEnvelope.signatures;
  refused(b, /didn’t sign/);
});

test('a signed statement of another kind doesn’t pass as a build', () => {
  refused(statement({ payloadType: 'application/json' }), /isn’t a build/);
  refused(statement({ statement: { ...STATEMENT, predicateType: 'https://in-toto.io/attestation/release/v0.2' } }), /isn’t a build/);
  refused(statement({ statement: { ...STATEMENT, _type: 'https://in-toto.io/Statement/v0.1' } }), /isn’t a build/);
});

test('a build statement that names anything but one package is refused', () => {
  refused(statement({ statement: { ...STATEMENT, subject: [] } }), /one package/);
  refused(statement({ statement: { ...STATEMENT, subject: [STATEMENT.subject[0], STATEMENT.subject[0]] } }), /one package/);
  for (const name of [
    'postbox-5.93.0.tgz',
    'other-5.93.0-format5.tgz',
    'postbox-5.93-format5.tgz',
    'postbox-05.93.0-format5.tgz',
    '../postbox-5.93.0-format5.tgz',
    'postbox-5.93.0-format5.tgz\n',
  ])
    refused(statement({ statement: subject({ name }) }), /one package/);
  for (const sha256 of ['', 'A'.repeat(64), `${'0'.repeat(64)}0`, undefined, ['0'.repeat(64)]])
    refused(statement({ statement: subject({ digest: { sha256 } }) }), /one package/);
});

test('whatever isn’t a signed statement is refused the same way', () => {
  for (const text of ['', 'null', '[]', '{}', '<html>', JSON.stringify({ verificationMaterial: { tlogEntries: [null] }, dsseEnvelope: {} })])
    assert.throws(() => readRelease(text, { trust }), { code: 'UNVERIFIED' });
  const b = statement();
  for (const cut of [0, 1, 40, 200]) {
    const rawBytes = Buffer.from(b.verificationMaterial.certificate.rawBytes, 'base64').subarray(0, cut).toString('base64');
    refused({ ...b, verificationMaterial: { ...b.verificationMaterial, certificate: { rawBytes } } }, /./);
  }
});

test('a value that only says how long it is takes no memory: it’s refused before it’s read', () => {
  const places = /** @type {((b: any) => void)[]} */ ([
    (b) => (b.verificationMaterial.certificate.rawBytes = { length: 8 }),
    (b) => (entryOf(b).inclusionPromise.signedEntryTimestamp = { length: 8 }),
    (b) => (b.dsseEnvelope.payload = { length: 8 }),
  ]);
  for (const put of places) {
    const b = statement();
    put(b);
    refused(b, /isn’t text/);
  }
});
