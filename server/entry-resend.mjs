// An inbox entry’s one resend (#466): the loss of the turn that took it, a crash or a network failure after its harness
// accepted it, sends it again once, and a second loss fails it. A clean shutdown isn’t a loss: it marks what each turn it
// stopped took with that turn (`shutdownTurn`), and the start reopens it as it was, its one resend, or the loss that used
// it, unchanged (#2644). Delivery’s turnFailed and start apply it.

/** Back to waiting, untaken: the take’s acceptance mark goes with it, so a resend never shows as accepted before its own. */
export const REOPENED = /** @type {const} */ ({ state: 'waiting', takenBy: null, acceptedAt: null });

/** @typedef {{ resend?: boolean, takenBy?: string | null, shutdownTurn?: string | null }} Marks */

/** What a loss does with an entry its turn took: reopens it as a resend, or fails one that was a resend already. @param {Marks} e */
export const afterLoss = (e) => (e.resend ? /** @type {const} */ ({ state: 'failed' }) : { ...REOPENED, resend: true });

/** Whether a clean shutdown stopped the turn that has this taken entry. @param {Marks} e */
export const shutdownStopped = (e) => Boolean(e.shutdownTurn) && e.shutdownTurn === e.takenBy;

/** What the start does with an entry a turn had taken: one a clean shutdown stopped reopens as it was. @param {Marks} e */
export const atStart = (e) => (shutdownStopped(e) ? REOPENED : afterLoss(e));

/** Whether its agent was given it before: a loss sent it again, or a clean shutdown stopped a turn that had it. @param {Marks} e */
export const givenBefore = (e) => Boolean(e.resend || e.shutdownTurn);
