// What the checkout asks for before someone can sign up.

const EU = new Set(['AT', 'BE', 'DE', 'DK', 'ES', 'FI', 'FR', 'IE', 'IT', 'NL', 'PL', 'PT', 'SE']);

/**
 * The fields someone has to fill in. @param {{ country: string, kind: 'individual' | 'company' }} customer
 * @returns {string[]}
 */
export function requiredFields({ country, kind }) {
  const fields = ['email', 'password', 'name', 'card'];
  if (kind === 'company') fields.push('company');
  if (EU.has(country)) fields.push('vatNumber');
  return fields;
}
