// The snapshot reads the state at one sequence while the reducer keeps changing it. Keep only the first value of
// each changed slot and the original length of each changed list. Use the live value everywhere else.

const absent = Symbol('absent before this snapshot');

export class SnapshotView {
  /** @type {WeakMap<object, { fields: Map<string, any>, keys?: string[] }>} */
  #changes = new WeakMap();
  #changed = false;

  /** @param {any} record @param {string} key @param {boolean} [deleting] */
  remember = (record, key, deleting) => {
    this.#changed = true;
    let change = this.#changes.get(record);
    if (!change) this.#changes.set(record, (change = { fields: new Map() }));
    if (deleting && !change.keys) change.keys = this.keys(record);
    if (!change.fields.has(key)) change.fields.set(key, Object.hasOwn(record, key) ? record[key] : absent);
  };

  /** @param {any} record @param {string} key */
  get(record, key) {
    const fields = this.#changes.get(record)?.fields;
    if (!fields?.has(key)) return record[key];
    const value = fields.get(key);
    return value === absent ? undefined : value;
  }

  /** @param {any} record */
  keys(record) {
    const change = this.#changes.get(record);
    if (!change) return Object.keys(record);
    // Keep the original key order even when a reducer deletes and reinserts a key.
    return change.keys ?? Object.keys(record).filter((key) => change.fields.get(key) !== absent);
  }

  get replacer() {
    return this.#changed ? this.#replace : undefined;
  }

  /** Restores changed nested records as JSON visits them. @param {string} _key @param {any} value */
  #replace = (_key, value) => {
    if (!value || typeof value !== 'object' || !this.#changes.has(value)) return value;
    if (Array.isArray(value)) return Array.from({ length: this.get(value, 'length') }, (_, i) => this.get(value, String(i)));
    return Object.fromEntries(this.keys(value).map((key) => [key, this.get(value, key)]));
  };
}
