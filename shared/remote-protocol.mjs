// The contract between Postbox on the laptop and its daemon on a remote host (#120): the JSON lines spoken over the
// SSH channel’s stdio, over the daemon’s Unix socket (the shim) and over each runner’s Unix socket, and the layout of a
// turn’s folder on the host. Every message is validated where it enters a process, on both machines, by the validators
// here, so a message that one side builds and the other refuses is a bug in this file, not in either side. The design
// is designs/architecture/remote-hosts.md, “Remote hosts” (sections “The daemon”, “Postbox and the daemon”, “Postbox’s tools on the host”,
// “Permission prompts while nobody is connected”, “Files and cleanup”).
//
// It ships to the host with the daemon, so it imports only shared/, and like the rest of shared/ it imports no node:
// module at all: bytes are counted and decoded with the global TextEncoder and TextDecoder.
//
// Choices the design left open, decided here:
// - Framing: one JSON object per line, ended by \n, UTF-8. Every message has a `type`. A field the type doesn’t name is
//   refused, as is an unknown type, so a typo fails at the boundary instead of being ignored. The exception is a
//   permission request (`permission.request`, `prompt.request`): Claude Code owns its fields, so one it adds passes.
//   A line over REMOTE_LIMITS.lineBytes, invalid UTF-8, bad JSON or a refused message is reported as an error and
//   skipped; the reader carries on with the next line.
// - Messages on one channel are handled in the order they arrive, so Postbox may send `read` right after `start`.
// - `version` in `hello` is PROTOCOL_VERSION, an integer, not Postbox’s package version; a mismatch is the `version`
//   error. The package version names the code folder (`~/.postbox-remote/<version>/`), which keeps the repo’s layout
//   (server/remote/host/, shared/) so the host code’s relative imports work unchanged.
// - One token for all versions, at `~/.postbox-remote/token`, since a turn can outlive the daemon that started it. The
//   shim and the runners read it from that file, never from arguments, which other users can read through /proc.
// - Turn folders are `~/.postbox-remote/turns/<turn>/`, shared by every version; runner.json names the version that
//   started the turn. A turn ID is at most 36 characters (a UUID fits) and the runner’s socket is named `sock`, so its
//   path fits in Linux’s 108-byte sun_path for a home folder of up to 43 bytes; the daemon checks with socketPathFits.
// - `argv` is the harness’s arguments without the program: the daemon runs the program it found for `harness` (or the
//   path in `settings`’ claudePath, kiroPath or codexPath), so Postbox can only start a harness the daemon reported.
// - `files` are text (UTF-8) and land in the turn folder, mode 0600; their names are plain names that aren’t one of the
//   folder’s own files. A `file` stdin is the turn’s message file, message.jsonl, which `files` must carry. The one file
//   that belongs elsewhere is a Kiro agent file, `start.agentFile` (name and text only): the daemon puts it in the
//   agents folder of the Kiro home the runner will use, from start.env’s KIRO_HOME, its own, or ~/.kiro.
// - `attachments` (optional) are the person’s files from the turn’s message, which the agent there can’t read on the
//   laptop: each a plain name and its bytes as base64, so a binary file crosses whole. The daemon writes them under
//   the turn folder, `attachments/<name>` (ATTACHMENTS_DIR, 0700, each file 0600), and they go with the turn’s other
//   files when it ends. REMOTE_LIMITS caps how many and their decoded bytes, one and in all; Postbox refuses a
//   message over a limit before the turn starts, so none is dropped on the way.
// - `env` names are checked for shape only. Which names may go is the adapter’s `capabilities.remote.env`, checked on
//   the laptop; the token holder already runs any argv as the host’s user, so a list here would protect nothing.
// - `welcome` gives the daemon’s home folder, so Postbox can build absolute paths (the default
//   `~/postbox-work/agent.<persona id>` folder, the shim’s path for `--mcp-config`) without the host’s shell
//   expanding `~`. It also lists every turn folder it found, with its state, so a restarted Postbox knows what to
//   replay, and `unkilled: true` on an interrupted one, as its `ended` says it (#872).
// - Offsets are byte offsets into out.jsonl (or in.jsonl, `log: 'in'`, for rebuilding a Codex turn). A `line` carries
//   its own offset and `next`, the offset just past its \n; `ack.upTo` and a later `read.from` are a `next`. A last line
//   with no \n is sent only once the turn has ended, with `next` equal to the file’s size. A line over
//   REMOTE_LIMITS.streamLineBytes, or whose `line` message would encode to over lineBytes, is sent with `cut: true` and
//   empty text, so the stream moves on and the adapter can say a line was lost.
// - `ended` follows a turn’s last line on a `read` that’s following it, once per `read`; `exit` is null for an
//   interrupted turn (no live runner and no exit.json), and `unkilled: true` says its runner hung past the silence
//   ceiling and its process was still there after its SIGKILL, so it isn’t resumed on its own (#872).
// - `caught-up` follows a `read`’s first pass, once per `read`: it has sent every line the log had when that pass
//   reached the file’s end, and `size` is the offset past the last of them (the file’s size then, less a last line
//   still without its \n). A peer rebuilding from both logs (Codex) knows from it when it has seen what was there.
// - The conversation snapshot is `snapshot` (the whole thing, replacing any before) and `snapshot-items` (items added or
//   changed, by ID, in one thread). Each item carries the line read_conversation shows and the full text read_message
//   reads, both already worded by Postbox, so the daemon only pages them. Postbox sends `snapshot` before `start`, so
//   the reading tools never find it missing; the daemon keeps it for that turn ID until `start` writes it to the folder.
// - A shim tool call crosses to Postbox as `tool` unless the daemon answers it itself (TOOL_ROUTES). Postbox answers
//   every `tool` with `reply`: for a queued tool it’s the acknowledgement (the shim already returned), for an asked one
//   the daemon passes its text to the shim. The daemon resends unreplied tools and unanswered prompts after each
//   `hello`, so Postbox treats each as an identity and applies it once. prompts.jsonl and tools.jsonl in
//   the turn folder are reserved for that queue, so it survives a daemon restart.
// - A prompt’s or a tool call’s identity is (turn, id), never the ID alone: each turn’s shim picks its own `call` and
//   `permission` IDs, so two turns may both use 1. The daemon keys its pending prompts and tools by both, and every
//   message to or from Postbox that names one (`tool`, `prompt`, `prompt-expired`, `answer`, `reply`) carries `turn`.
// - A second Postbox gets `busy` unless its hello says `takeover`; the one it replaces gets `taken-over`. A hello whose
//   `instance` (a Postbox’s own name for itself, the same across its restarts) is the driver’s replaces that
//   connection without either: it’s the same Postbox back after its ssh died before the host noticed.
// - A turn left running under an older Postbox version on the host is relayed by this version’s daemon to that
//   version’s daemon, as a Postbox of its own (server/remote/host/relay.mjs, #759). The relay’s hello has an
//   `instance` that starts `relay_`, and a daemon never relays from such a connection. `relay { turn, version, state }`
//   tells Postbox a turn it couldn’t relay (`off`), or whose relay ended after carrying anything (`lost`).
// - A `stop` for a turn the daemon doesn’t have answers `no-turn`, and from then on a `start` for that turn is refused
//   with `turn-stopped`, on any connection: a start written to a channel that dropped may still reach the daemon after
//   the stop sent on the next one. A stop that comes while its turn’s start is under way waits for that start to
//   answer, and the start launches nothing if its runner hadn’t launched yet. So `no-turn` to a stop means the turn
//   won’t run there. The daemon keeps this in memory only: a restart ends the old channels too.
// - A `stop` with `keep` ends a turn whose reply has come while the background jobs it names run on (#1614): the CLI is
//   killed, each job’s processes are recorded (hostPaths().turnJobs), and `jobs { turn, jobs: [{ id, state }] }` says
//   which still run. It has no answer, and the turn runs on, if the turn has written past `at`, where Postbox had read to
//   when it decided, or if one of the jobs has ended: the CLI is about to say so itself. Postbox hears those lines and
//   decides again. Postbox asks later with `jobs { turn }`, answered from what runs at that moment, so an end that came
//   while Postbox was away needs no message of its own; `no-jobs` says the host has no record to tell by. `job-stop
//   { turn, job }` stops one, and a plain `stop` for a turn that ended so stops them all. A daemon that takes these says
//   `keepsJobs` in its welcome; with one that doesn’t, Postbox waits for the CLI to exit, as before.
// - `features` says what a peer takes beyond PROTOCOL_VERSION, and is new without a version number: Postbox sends it
//   after each welcome, and a shim right after its hello, so a daemon from before it refuses it as a message it doesn’t
//   carry and nothing else changes. The daemon marks a `tool` with `images` only when both its Postbox and the calling
//   shim said `images`; only then does Postbox’s `reply`, and the daemon’s `result`, carry a review’s pictures (#2581).
// - Settings that the host enforces (HOST_ENFORCED) go in `hello.settings`, with remote-settings.mjs’s names, units
//   and ranges; HOST_DEFAULTS applies to any not sent. The rest of a host’s settings stay on the laptop.
// - `check` asks the daemon to run the host’s sign-in check, the signInCheck its driver’s hello sent, as an argument
//   list with no shell and no stdin, for at most SIGN_IN_CHECK_MS; `checked` says how it exited (ok is exit code 0;
//   code is null when it couldn’t start, was killed or ran out of time). One `checked` answers each `check`, in the
//   order they came; a hello with no signInCheck gets the `no-check` error instead. Postbox uses it to resume after
//   Sign-in needed only when the check passes (D2), and to warn before a turn.
// - `models` asks the daemon which models the host’s own CLI for a harness offers: the program the welcome reported,
//   asked as the laptop’s adapter asks it (server/remote/host/harness-models.mjs), with the login shell’s PATH, which
//   runs no model. `listed` answers each, naming its harness, with none when the harness isn’t there or couldn’t list.
//   It’s new in this version of the protocol without a new version number: a daemon from before it refuses the line
//   as a message it doesn’t carry (`error`, code `bad-message`, with no `re`, worded as refusesType reads it), and
//   Postbox suggests the last list it kept and says the host’s Postbox is older (#1304, #1318).
// - `forget { persona }` asks the daemon to remove a deleted persona’s memory folder, ~/.postbox-remote/memory/<persona>,
//   and nothing else; `forgotten` answers it, also when there was none. Also new without a version number: a daemon
//   from before it refuses it as `models`’ do, and the removal stays owed until the host runs this version (#491).
//   A refused `forget` is an `error` with `re: 'forget'` and its `persona`, so Postbox settles nothing but that one and
//   reads the rest of that connection’s answers (#1683).
// - `signins {}` asks the daemon whether each harness its welcome found is signed in, by that harness’s own status
//   command (server/remote/host/harness-signin.mjs), run as an argument list with no shell and no stdin, for at most
//   15 s; a sign-in is kept 60 s, and a sign-out or unknown is asked again. `signed { harnesses }` answers it, one
//   entry per harness found: its name, its state (SIGN_IN_STATES) and, when signed in, the sign-in’s method and when it
//   runs out (epoch ms, or null), never the command’s own output, which names the account. Also new without a version
//   number: a daemon from before it refuses it as `models`’ do, and Postbox reads that as unknown (#1608).
// - `accounts { salt }` asks which account each harness there is signed in to, answered by `accounted { harnesses }`
//   with an HMAC of each, keyed by the run’s salt, or null (#2484): remote-protocol-accounts.mjs has both.
// - `place` makes or closes a temporary agent’s copy of its parent’s folder, answered by `placed` (#1614):
//   remote-protocol-place.mjs has both.
// - `file-put`, `file-read` and `file-end` move a file a chunk at a time, answered by `file-took`, `file-chunk` or
//   `file-gone` (#2592): remote-protocol-transfer.mjs has them.
//
// This module is the protocol’s one entry point, and its parts are the remote-protocol-*.mjs modules beside it, one
// concern each: constants, checks (single values), parts (what several messages carry), files (the host’s), the
// channels’ messages (channels-postbox, channels-host), messages (check, build, parse) and framing.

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
