// How a tool’s picture reaches an agent’s model: as an image in the answer, or as a file the agent opens.

/**
 * Whether a tool’s answer carries its pictures as images: where the backend sees them, but on this computer not for one
 * whose scripts print an answer whole, which opens a file instead. On a host there’s no file to open.
 * @param {any} capabilities @param {{ remote?: boolean }} [o]
 */
export const answersWithImages = (capabilities, { remote = false } = {}) => capabilities?.images === true && (remote || !capabilities.scriptsTools);

/** What a prompt calls the tool a backend opens files with. */
export const FILE_TOOL = 'your file tool';

/**
 * What opens a picture’s file so the model sees it. Codex has no file tool but its shell, which would print the file as
 * text, so its own image tool is named. @param {any} capabilities
 */
export const pictureOpener = (capabilities) => (capabilities?.scriptsTools ? 'view_image' : FILE_TOOL);
