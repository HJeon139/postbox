// What a Settings form’s save is sending, by what it saves, until the save is answered. The same form opened again
// meanwhile starts from it, since the page doesn’t hold it yet and saving the older values there would undo it, as a
// host’s editor does (app/js/hosts-save.mjs, #2766).

/** @type {Map<string, any>} */
const sent = new Map();

/** Keeps a save’s values until it’s answered, and gives its answer back. @template T @param {string} id @param {any} values @param {Promise<T>} request */
export const sending = (id, values, request) => {
  sent.set(id, values);
  return request.finally(() => {
    if (sent.get(id) === values) sent.delete(id);
  });
};

/** The values a save on its way was sent with, if there is one. @param {string} id @returns {any} */
export const sentValues = (id) => sent.get(id);
