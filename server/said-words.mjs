// The person’s words as they’re compared: a quote a model gives is checked against what they typed, whatever its case,
// its quotation marks or its spacing (server/write-intent.mjs).

/** Lowercase, straight quotes and single spaces, for comparing words. */
export const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
