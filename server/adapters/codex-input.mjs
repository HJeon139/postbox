// What a Codex turn starts with: its text, and the pictures attached to the messages it delivers (#2305). The text names
// each file’s path, as on every backend, but GPT-6 Luna, asked what a picture shows, sometimes answered without opening
// it. As localImage, Codex puts the picture itself in front of the model. It reads the file where it runs, so on a host
// the path is the copy there.

import { extname } from 'node:path';
import { attachedFiles } from './attached-files.mjs';
import { pictureInputs } from './turn-pictures.mjs';

/** The kinds of picture Codex’s models take, by the extension Postbox stores an upload under. */
const PICTURES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);

/** @param {string} text @param {any} message @param {(a: any) => string | null} pathOf  where an attachment is, as Codex sees it */
export const codexInput = (text, message, pathOf) => [
  { type: 'text', text },
  ...attachedFiles(message, pathOf)
    .filter((path) => PICTURES.has(extname(path).toLowerCase()))
    .map((path) => ({ type: 'localImage', path })),
  // A review’s pictures, the same way (turn-pictures.mjs, #2581).
  ...pictureInputs(message, pathOf),
];
