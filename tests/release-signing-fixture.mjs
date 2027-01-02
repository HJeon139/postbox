// A stand-in for what signs a release (designs/architecture/live-update.md, “What proves a download is ours”): an
// authority, a log and a workflow’s key made here, and the statement they sign, in the form GitHub gives one. A test
// passes what it wants wrong.

import { createHash, generateKeyPairSync, sign, X509Certificate } from 'node:crypto';

const sha256 = (/** @type {Buffer} */ b) => createHash('sha256').update(b).digest();
const keys = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });

// ── Certificates, as DER ─────────────────────────────────────────────────────────────────

/** @param {number} tag @param {...Buffer} parts */
function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  if (body.length < 128) return Buffer.concat([Buffer.from([tag, body.length]), body]);
  const size = body.length.toString(16).padStart(body.length > 255 ? 4 : 2, '0');
  return Buffer.concat([Buffer.from([tag, 0x80 | (size.length / 2)]), Buffer.from(size, 'hex'), body]);
}
const seq = (/** @type {Buffer[]} */ ...parts) => der(0x30, ...parts);
const oid = (/** @type {string} */ hex) => der(0x06, Buffer.from(hex, 'hex'));
export const text = (/** @type {string} */ s, tag = 0x0c) => der(tag, Buffer.from(s));
const time = (/** @type {number} */ ms) => der(0x18, Buffer.from(`${new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`));
const name = (/** @type {string} */ cn) => seq(der(0x31, seq(oid('550403'), text(cn))));
const ECDSA_SHA256 = seq(oid('2a8648ce3d040302'));
export const extension = (/** @type {string} */ id, /** @type {Buffer} */ value) => seq(oid(id), der(0x04, value));
/** Fulcio’s field n, 1.3.6.1.4.1.57264.1.n. */
export const fulcio = (/** @type {number} */ n) => `2b0601040183bf3001${n.toString(16).padStart(2, '0')}`;

/** @param {{ subject: string, issuer: string, key: import('node:crypto').KeyObject, by: import('node:crypto').KeyObject, from: number, to: number, extensions: Buffer[] }} o */
function certificate({ subject, issuer, key, by, from, to, extensions }) {
  const spki = key.export({ type: 'spki', format: 'der' });
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([1])),
    ECDSA_SHA256,
    name(issuer),
    seq(time(from), time(to)),
    name(subject),
    spki,
    der(0xa3, seq(...extensions)),
  );
  return seq(tbs, ECDSA_SHA256, der(0x03, Buffer.from([0]), sign('sha256', tbs, by)));
}
const CA = extension('551d13', seq(der(0x01, Buffer.from([0xff]))));

// ── The signer ───────────────────────────────────────────────────────────────────────────

export const AT = Date.UTC(2027, 0, 2, 12);
const MINUTE = 60_000;

/** Whose release it is, as the certificate’s fields say it. */
export const FROM = {
  8: 'https://token.actions.githubusercontent.com',
  9: 'https://github.com/HJeon139/postbox/.github/workflows/release.yml@refs/heads/main',
  11: 'github-hosted',
  12: 'https://github.com/HJeon139/postbox',
  14: 'refs/heads/main',
  15: '1428077427',
};

export const PACKAGE = Buffer.from('the package’s bytes');
export const STATEMENT = {
  _type: 'https://in-toto.io/Statement/v1',
  subject: [{ name: 'postbox-5.93.0-format5.tgz', digest: { sha256: sha256(PACKAGE).toString('hex') } }],
  predicateType: 'https://slsa.dev/provenance/v1',
  predicate: {},
};

/** The log’s own record of an entry, signed by it. @param {any} body @param {number} at @param {import('node:crypto').KeyPairKeyObjectResult} log */
function logged(body, at, log) {
  const logId = sha256(log.publicKey.export({ type: 'spki', format: 'der' }));
  const canonicalizedBody = Buffer.from(JSON.stringify(body)).toString('base64');
  const [integratedTime, logIndex] = [Math.floor(at / 1000), 42];
  const promised = JSON.stringify({ body: canonicalizedBody, integratedTime, logID: logId.toString('hex'), logIndex });
  return {
    logIndex: String(logIndex),
    logId: { keyId: logId.toString('base64') },
    integratedTime: String(integratedTime),
    inclusionPromise: { signedEntryTimestamp: sign('sha256', Buffer.from(promised), log.privateKey).toString('base64') },
    canonicalizedBody,
  };
}

/** An authority and a log, and what Postbox is told of them. */
export function signer() {
  const ca = keys();
  const log = keys();
  const year = 365 * 24 * 60 * MINUTE;
  const authority = { subject: 'authority', issuer: 'authority', key: ca.publicKey, by: ca.privateKey, from: AT - year, to: AT + year };
  const trust = { authority: new X509Certificate(certificate({ ...authority, extensions: [CA] })), log: log.publicKey };
  /**
   * A signed statement. @param {{ statement?: any, fields?: Record<number, string | Buffer>, extensions?: Buffer[], payloadType?: string,
   *   at?: number, to?: number, isCa?: boolean, issuer?: string, by?: import('node:crypto').KeyObject, entry?: (body: any) => void }} [o]
   *   fields: the certificate’s, over FROM; a Buffer is the value’s own DER. extensions: more of them. at: when the log
   *   took it. to: the certificate’s last moment. issuer, by: the name and the key that issue the certificate, in place
   *   of the authority’s. entry: changes the log’s entry before the log signs it.
   */
  function statement({
    statement: said = STATEMENT,
    fields = {},
    extensions = [],
    payloadType = 'application/vnd.in-toto+json',
    at = AT,
    to = AT + 9 * MINUTE,
    isCa = false,
    issuer = 'authority',
    by = ca.privateKey,
    entry,
  } = {}) {
    const own = keys();
    const all = Object.entries({ ...FROM, ...fields }).map(([n, v]) => extension(fulcio(Number(n)), Buffer.isBuffer(v) ? v : text(v)));
    all.push(...extensions, ...(isCa ? [CA] : []));
    const cert = certificate({ subject: 'run', issuer, key: own.publicKey, by, from: AT - MINUTE, to, extensions: all });
    const payload = Buffer.from(JSON.stringify(said));
    const signed = Buffer.concat([Buffer.from(`DSSEv1 ${payloadType.length} ${payloadType} ${payload.length} `), payload]);
    const sig = sign('sha256', signed, own.privateKey).toString('base64');
    const verifier = Buffer.from(new X509Certificate(cert).toString()).toString('base64');
    const body = {
      apiVersion: '0.0.1',
      kind: 'dsse',
      spec: { payloadHash: { algorithm: 'sha256', value: sha256(payload).toString('hex') }, signatures: [{ signature: sig, verifier }] },
    };
    entry?.(body);
    return {
      mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
      verificationMaterial: { certificate: { rawBytes: cert.toString('base64') }, tlogEntries: [logged(body, at, log)] },
      dsseEnvelope: { payload: payload.toString('base64'), payloadType, signatures: [{ sig }] },
    };
  }
  return { trust, statement };
}
