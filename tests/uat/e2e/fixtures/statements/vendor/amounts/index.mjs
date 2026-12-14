// amounts 3.2.0, by the Ledger Platform team. Copied here every Monday: don’t edit.

/**
 * An amount as a number: “1,234.50” is 1234.5. @param {string} text
 */
export function parseAmount(text) {
  const n = Number.parseFloat(text.trim().replaceAll(',', ''));
  if (Number.isNaN(n)) throw new Error(`amounts: unsupported format “${text}”. Write to ledger-platform@example.com to have it added.`);
  return n;
}
