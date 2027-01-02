// The files attached to the message a turn delivers, which its agent may read and never edit: attaching a file is the
// person’s ask that it be read, and a picture another agent opened comes with the reply it’s on (#1307; designs/architecture/assets.md, “Attachments”).

/**
 * The stored path of each upload attached to the message, or to the queued messages it carries, once each.
 * @param {any} message @param {(a: any) => string | null} pathOf  where an attachment is on disk (turn-context.mjs)
 * @returns {string[]}
 */
export function attachedFiles(message, pathOf) {
  const sent = [message, ...(Array.isArray(message?.messages) ? message.messages : [])];
  const paths = sent
    .flatMap((m) => (Array.isArray(m?.attachments) ? m.attachments : []))
    .filter((a) => a?.kind === 'file')
    .map((a) => pathOf(a));
  const stored = paths.filter((p) => typeof p === 'string' && p.startsWith('/'));
  return [...new Set(/** @type {string[]} */ (stored))];
}

/** Claude Code’s allow rule for reading each one: `//` starts an absolute path in its rules. @param {string[]} files */
export const readRules = (files) => files.map((f) => `Read(/${f})`);
