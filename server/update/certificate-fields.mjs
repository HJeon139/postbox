// Reads the fields a Sigstore certificate says its run by, such as the repository and the workflow. Node’s own
// X509Certificate checks signatures and dates, but gives no extension it doesn’t know, so this walks the certificate’s
// DER to them (designs/architecture/live-update.md, “What proves a download is ours”).

/** 1.3.6.1.4.1.57264.1, whose field n is this and n (Fulcio’s list of its OIDs). */
const FULCIO = '2b0601040183bf3001';
const SEQUENCE = 0x30;
const UTF8_STRING = 0x0c;
/** Where a certificate keeps its extensions: [3], in its signed part. */
const EXTENSIONS = 0xa3;

/** The elements one after another in some DER. A length that runs past the end throws. @param {Buffer} bytes */
function elements(bytes) {
  const found = [];
  for (let at = 0; at < bytes.length; ) {
    let start = at + 2;
    let length = bytes.readUInt8(at + 1);
    if (length & 0x80) {
      const size = length & 0x7f; // the length’s own length; 0 is BER’s open end, which DER doesn’t have
      if (size < 1 || size > 4) throw new Error('The certificate has a length that isn’t DER.');
      length = bytes.readUIntBE(start, size);
      start += size;
    }
    const end = start + length;
    if (end > bytes.length) throw new Error('The certificate is cut short.');
    found.push({ tag: bytes[at], body: bytes.subarray(start, end) });
    at = end;
  }
  return found;
}

/**
 * The certificate’s fields by number, such as 9 for the workflow. A field given twice throws: which one counts would be
 * a guess. Only fields 8 and up, whose values are DER strings, are read.
 * @param {Buffer} raw  the whole certificate @returns {Map<number, string>}
 */
export function certificateFields(raw) {
  const [certificate] = elements(raw);
  const [signed] = elements(certificate.body);
  const held = elements(signed.body).find((e) => e.tag === EXTENSIONS);
  const fields = new Map();
  if (!held) return fields;
  const [list] = elements(held.body);
  for (const extension of elements(list.body).filter((e) => e.tag === SEQUENCE)) {
    const parts = elements(extension.body);
    const id = parts[0].body.toString('hex');
    if (!id.startsWith(FULCIO) || id.length !== FULCIO.length + 2) continue;
    const field = Number.parseInt(id.slice(-2), 16);
    if (field < 8) continue;
    if (fields.has(field)) throw new Error(`The certificate gives field ${field} twice.`);
    const [value] = elements(parts[parts.length - 1].body);
    if (value?.tag === UTF8_STRING) fields.set(field, value.body.toString('utf8'));
  }
  return fields;
}
