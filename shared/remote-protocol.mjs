// The contract between Postbox and its daemon on a host: JSON lines over ssh’s stdio and the host’s Unix sockets, and
// a turn folder’s layout. Every message is validated where it enters a process, so one that one side builds and the
// other refuses is a bug here. It ships to the host, so it imports only shared/, and it loads in the browser too, so it
// imports no node: module: bytes are counted and decoded with the global TextEncoder and TextDecoder. Tokens are read
// from files, never arguments, which other users read through /proc. A turn ID’s 36 characters at most keep its
// socket’s path within Linux’s sun_path for a home folder of up to 43 bytes, and socketPathFits checks every one
// (designs/architecture/remote-protocol.md, “Framing” and “Versions, tokens and turn folders”).

import { utf8Bytes } from './remote-protocol-checks.mjs';
import {
  ATTACHMENTS_DIR,
  carriesBlockFiles,
  DIR_MODE,
  ERROR_CODES,
  FILE_MODE,
  HARNESSES,
  HOST_DEFAULTS,
  HOST_ENFORCED,
  LOGIN_COMMANDS,
  MESSAGE_FILE,
  PROTOCOL_VERSION,
  RELAY_PREFIX,
  REMOTE_DIR,
  REMOTE_LIMITS,
  SIGN_IN_CHECK_MS,
  SIGN_IN_KEEP_MS,
  SIGN_IN_STATES,
  SIGN_IN_STATUS_MS,
  SOCKET_PATH_BYTES,
  STDIN_KINDS,
  TOOL_ROUTES,
  TURN_FILES,
  takenOverText,
  toolRoute,
} from './remote-protocol-constants.mjs';
import { hostPaths, socketPathFits, validateExitRecord, validateRunnerRecord, validateStartRecord } from './remote-protocol-files.mjs';
import { createLineReader, createMessageReader } from './remote-protocol-framing.mjs';
import {
  CHANNEL_NAMES,
  encode,
  encodedBytes,
  message,
  messageTypes,
  parseLine,
  refusesType,
  VALIDATORS,
  validateMessage,
} from './remote-protocol-messages.mjs';
import { lookedText } from './remote-protocol-parts.mjs';

export {
  ATTACHMENTS_DIR,
  CHANNEL_NAMES,
  carriesBlockFiles,
  createLineReader,
  createMessageReader,
  DIR_MODE,
  ERROR_CODES,
  encode,
  encodedBytes,
  FILE_MODE,
  HARNESSES,
  HOST_DEFAULTS,
  HOST_ENFORCED,
  hostPaths,
  LOGIN_COMMANDS,
  lookedText,
  MESSAGE_FILE,
  message,
  messageTypes,
  PROTOCOL_VERSION,
  parseLine,
  RELAY_PREFIX,
  REMOTE_DIR,
  REMOTE_LIMITS,
  refusesType,
  SIGN_IN_CHECK_MS,
  SIGN_IN_KEEP_MS,
  SIGN_IN_STATES,
  SIGN_IN_STATUS_MS,
  SOCKET_PATH_BYTES,
  STDIN_KINDS,
  socketPathFits,
  TOOL_ROUTES,
  TURN_FILES,
  takenOverText,
  toolRoute,
  utf8Bytes,
  VALIDATORS,
  validateExitRecord,
  validateMessage,
  validateRunnerRecord,
  validateStartRecord,
};

/** @typedef {import('./remote-protocol-constants.mjs').Harness} Harness */
/** @typedef {import('./remote-protocol-constants.mjs').SignInState} SignInState */
/** @typedef {import('./remote-protocol-files.mjs').ExitRecord} ExitRecord */
/** @typedef {import('./remote-protocol-files.mjs').RunnerRecord} RunnerRecord */
/** @typedef {import('./remote-protocol-files.mjs').StartRecord} StartRecord */
/** @typedef {import('./remote-protocol-messages.mjs').Channel} Channel */
/** @template T @typedef {import('./remote-protocol-checks.mjs').Result<T>} Result */
/** @typedef {import('./remote-protocol-framing.mjs').LineError} LineError */
/** @typedef {import('./remote-protocol-framing.mjs').LineSpan} LineSpan */
