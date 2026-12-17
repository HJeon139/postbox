// Provider failures are distinct from Postbox and transport errors (#118).

/** @param {string} message @param {{ kind: string } | null} failure */
export function modelStopMessage(message, failure) {
  if (message.startsWith('The model stopped this turn:')) return message;
  return failure?.kind === 'quota' || failure?.kind === 'transient' ? `The model stopped this turn: ${message}` : message;
}
