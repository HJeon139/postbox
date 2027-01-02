// Checks a statement GitHub’s artifact attestations signed, with Node’s own crypto (designs/architecture/live-update.md,
// “What proves a download is ours”, which also says what this leaves out). The order matters: nothing a statement says
// is read before its signature holds.

import { createHash, verify, X509Certificate } from 'node:crypto';
import { certificateFields } from './certificate-fields.mjs';

const PAYLOAD_TYPE = 'application/vnd.in-toto+json';
const STATEMENT_TYPE = 'https://in-toto.io/Statement/v1';
const BUILD = 'https://slsa.dev/provenance/v1';

/**
 * Whom Postbox believes: the certificate of the authority that names a run, and the public log’s key.
 * @typedef {{ authority: X509Certificate, log: import('node:crypto').KeyObject }} Trust
 */

/** A statement that doesn’t hold. @param {string} message @param {unknown} [cause] */
export const unverified = (message, cause) => Object.assign(new Error(message, { cause }), { code: 'UNVERIFIED' });

/** @param {unknown} holds @param {string} why @returns {asserts holds} */
function must(holds, why) {
  if (!holds) throw unverified(why);
}

/** What base64 text holds. Buffer.from would make an object as many bytes as its `length` claims. @param {unknown} base64 */
function bytesOf(base64) {
  must(typeof base64 === 'string', 'A value in the release’s signed statement isn’t text.');
  return Buffer.from(base64, 'base64');
}
const sha256 = (/** @type {Buffer} */ bytes) => createHash('sha256').update(bytes).digest('hex');

/** The run’s certificate, which the authority issued. @param {any} material @param {Trust} trust */
function certificateIn(material, { authority }) {
  const certificate = new X509Certificate(bytesOf(material.certificate.rawBytes));
  const issued = certificate.checkIssued(authority) && certificate.verify(authority.publicKey);
  must(issued && !certificate.ca, 'The release’s certificate isn’t one Sigstore’s authority issued for a run.');
  return certificate;
}

/**
 * When the public log took the entry, in ms, and what the entry says: the log’s signature covers both.
 * @param {any} material @param {Trust} trust
 */
function loggedIn(material, { log }) {
  must(material.tlogEntries.length === 1, 'The release doesn’t have exactly one log entry.');
  const [entry] = material.tlogEntries;
  const integratedTime = Number(entry.integratedTime);
  // What the log signs, as RFC 8785 writes it: its keys in this order, and no spaces.
  const promised = JSON.stringify({
    body: entry.canonicalizedBody,
    integratedTime,
    logID: sha256(log.export({ type: 'spki', format: 'der' })),
    logIndex: Number(entry.logIndex),
  });
  const held = verify('sha256', Buffer.from(promised), log, bytesOf(entry.inclusionPromise.signedEntryTimestamp));
  must(held, 'Sigstore’s log didn’t sign the release’s log entry.');
  return { at: integratedTime * 1000, body: JSON.parse(bytesOf(entry.canonicalizedBody).toString('utf8')) };
}

/** Whether a log entry is of this payload, signature and certificate. @param {any} body @param {Buffer} payload @param {string} sig @param {X509Certificate} certificate */
function isEntryOf(body, payload, sig, certificate) {
  if (body.kind !== 'dsse' || body.apiVersion !== '0.0.1') return false;
  const { payloadHash, signatures } = body.spec;
  if (payloadHash.algorithm !== 'sha256' || payloadHash.value !== sha256(payload)) return false;
  if (signatures.length !== 1 || signatures[0].signature !== sig) return false;
  return new X509Certificate(bytesOf(signatures[0].verifier)).raw.equals(certificate.raw);
}

/** @param {string} text @param {{ trust: Trust, from: Record<number, string> }} o */
function check(text, { trust, from }) {
  const { verificationMaterial: material, dsseEnvelope: envelope } = JSON.parse(text);
  const certificate = certificateIn(material, trust);
  const { at, body } = loggedIn(material, trust);
  for (const { validFrom, validTo } of [certificate, trust.authority])
    must(Date.parse(validFrom) <= at && at <= Date.parse(validTo), 'The release was signed when its certificate wasn’t valid.');

  must(envelope.signatures.length === 1, 'The release doesn’t have exactly one signature.');
  const payload = bytesOf(envelope.payload);
  const [{ sig }] = envelope.signatures;
  must(isEntryOf(body, payload, sig, certificate), 'The release’s log entry is of another statement.');
  must(envelope.payloadType === PAYLOAD_TYPE, 'What was signed isn’t a build.');
  const signed = Buffer.concat([Buffer.from(`DSSEv1 ${PAYLOAD_TYPE.length} ${PAYLOAD_TYPE} ${payload.length} `), payload]);
  must(verify('sha256', signed, certificate.publicKey, bytesOf(sig)), 'The certificate’s key didn’t sign the release.');

  const fields = certificateFields(certificate.raw);
  for (const [field, value] of Object.entries(from))
    must(fields.get(Number(field)) === value, `The release’s certificate names another source than Postbox’s (field ${field}).`);

  const statement = JSON.parse(payload.toString('utf8'));
  must(statement._type === STATEMENT_TYPE && statement.predicateType === BUILD, 'What was signed isn’t a build.');
  return statement;
}

/**
 * The build statement in a signed bundle, once everything about it holds. Whatever else the text is, cut short or not
 * JSON at all, throws the same UNVERIFIED.
 * @param {string} text  the bundle @param {{ trust: Trust, from: Record<number, string> }} o
 *   from: the certificate’s fields that must have these values (certificateFields)
 * @returns {any}  the in-toto statement
 */
export function signedStatement(text, o) {
  try {
    return check(text, o);
  } catch (e) {
    if (/** @type {any} */ (e).code === 'UNVERIFIED') throw e;
    throw unverified(`The release’s signed statement can’t be read: ${e instanceof Error ? e.message : e}`, e);
  }
}
