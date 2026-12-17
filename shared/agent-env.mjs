// Recording belongs to Postbox, not to commands run by its agents.
/** @param {NodeJS.ProcessEnv} env */
export function agentEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !/^POSTBOX_.*_RECORD$/.test(key)));
}
