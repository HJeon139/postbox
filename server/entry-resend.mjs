// An inbox entry’s one resend (#466): the loss of the turn that took it, a crash or a network failure after its harness
// accepted it, sends it again once, and a second loss fails it. Delivery’s turnFailed and start apply it.

/** Back to waiting, untaken: the take’s acceptance mark goes with it, so a resend never shows as accepted before its own. */
export const REOPENED = /** @type {const} */ ({ state: 'waiting', takenBy: null, acceptedAt: null });

/** What a loss does with an entry its turn took: reopens it as a resend, or fails one that was a resend already. @param {{ resend: boolean }} e */
export const afterLoss = (e) => (e.resend ? /** @type {const} */ ({ state: 'failed' }) : { ...REOPENED, resend: true });
