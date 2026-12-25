// The broker’s tool calls (#120): a shim’s call answered by its route (TOOL_ROUTES), from the snapshot, or written
// down and sent to Postbox once it’s checked and its files are read as the laptop would; and Postbox’s reply to it.
// broker.mjs’s header says what’s written down when.

import { hostBlockRefusal } from '../../../shared/block-updates.mjs';
import { validateBlock } from '../../../shared/catalog.mjs';
import { carriesBlockFiles, encodedBytes, REMOTE_LIMITS, TURN_FILES, takenOverText, toolRoute } from '../../../shared/remote-protocol.mjs';
import { PICTURE_TOOLS } from '../../../shared/remote-protocol-parts.mjs';
import { cutText } from '../../../shared/text-parts.mjs';
import { filesReader, withoutFiles } from './broker-files.mjs';
import { armReadTimer, claim, detached, readLocal, settled, settleOffline, settleTaken } from './broker-offline.mjs';
import { sendTool, withoutPictures } from './broker-pictures.mjs';
import { note, record, refusal, startOf, unrecorded, written } from './broker-records.mjs';
import { attachedFor, key, otherDriver, QUEUED_TEXT, takes, toOwner } from './broker-state.mjs';

/**
 * @typedef {import('./broker-state.mjs').Broker} Broker
 * @typedef {import('./broker-state.mjs').Tool} Tool
 * @typedef {import('./broker-state.mjs').ShimConn} ShimConn
 * @typedef {import('./broker-files.mjs').Prepared} Prepared
 */

/**
 * A call for Postbox: shown, checked or read from the agent’s folder as the laptop would before it’s queued.
 * @param {Broker} b @param {string} turn @param {string} name @param {Record<string, any>} args @returns {Promise<Prepared>}
 */
export async function prepare(b, turn, name, args) {
  let out = args;
  // An app’s files, and a review block’s images (#780), are in the agent’s folder here, which Postbox can’t read.
  const inline = filesReader(name, args);
  if (inline) {
    const start = await startOf(b, turn);
    if (!start) return { ok: false, text: `There’s no turn ${turn} on this host.` };
    const r = await inline(start.folder, args);
    if (!r.ok) return r;
    out = r.args;
  }
  // Only what the laptop would refuse outright is refused here: an invalid block (#1319), by this host’s catalog. An
  // outcome or a withdraw isn’t a block, and Postbox checks it against the block it names (server/blocks.mjs, #854).
  // A review’s files aren’t the catalog’s: Postbox takes them off the block before it validates it.
  const update = carriesBlockFiles(name, out) ? withoutFiles(out.block) : out.block;
  const refused = hostBlockRefusal(name, update);
  if (refused) return { ok: false, text: refused };
  // An update with neither code nor files has nothing to change (#1751): the laptop’s refusal, said in the call here too.
  if (name === 'update_app' && out.code == null && out.files === undefined)
    return { ok: false, text: 'Send code, codePath or files: an update with none of them has nothing to change.' };
  // An app the laptop would refuse, shown or updated, is refused here too, so the agent hears it in the call (#1319).
  if ((name === 'update_app' || name === 'show_app') && typeof out.code === 'string') {
    const v = validateBlock({
      id: out.id,
      type: 'app',
      version: 1,
      fallback: 'x',
      code: out.code,
      ...(out.permissions ? { permissions: out.permissions } : {}),
    });
    if (!v.ok) return { ok: false, text: `${name === 'show_app' ? 'The app wasn’t shown' : 'The update was invalid'}: ${v.errors.join(' ')}` };
  }
  const size = encodedBytes({ type: 'tool', turn, id: 'x'.repeat(128), name, args: out });
  if (size > REMOTE_LIMITS.lineBytes)
    return {
      ok: false,
      text: `${name} comes to ${(size / 1024 / 1024).toFixed(1)} MiB once its files are read, over the ${REMOTE_LIMITS.lineBytes / 1024 / 1024} MiB one call from this host to Postbox can carry. Send fewer or smaller files.`,
    };
  return { ok: true, args: out };
}

/** A call’s tool message, encoded, in bytes. @param {string} turn @param {string} name @param {Record<string, any>} args */
export const toolBytes = (turn, name, args) => encodedBytes({ type: 'tool', turn, id: 'x'.repeat(128), name, args });
const mib = (/** @type {number} */ n) => `${(n / 1024 / 1024).toFixed(1)} MiB`;

/**
 * Why a turn can’t queue another call, or '': it has as many waiting for Postbox, or as many bytes of them, as the
 * host keeps (queueLimits, REMOTE_LIMITS), or its record of calls, which a restart reads whole, is full.
 * @param {Broker} b @param {string} turn @param {string} name @param {number} bytes
 */
async function queueFull(b, turn, name, bytes) {
  const waiting = [...b.tools.values()].filter((t) => t.turn === turn && !t.replied);
  const held = waiting.reduce((n, t) => n + (t.bytes ?? 0), 0);
  if (waiting.length >= b.queueLimits.calls || held + bytes > b.queueLimits.bytes)
    return `This turn already has ${waiting.length} calls (${mib(held)}) waiting for Postbox, as many as this host keeps, so ${name} wasn’t sent. Once Postbox is connected and has taken them, call it again.`;
  const size = await b.io.stat(b.p.turn(turn, TURN_FILES.tools)).then(
    (st) => st.size,
    () => 0,
  );
  if (size + bytes > b.queueLimits.recordBytes)
    return `This turn’s record of its calls on this host has reached ${mib(b.queueLimits.recordBytes)}, the most it keeps, so ${name} wasn’t sent. Finish this turn and carry on in the next.`;
  return '';
}

/**
 * Runs fn after the turn’s calls already being admitted, so their checks and takes don’t interleave.
 * @template T @param {Broker} b @param {string} turn @param {() => Promise<T>} fn @returns {Promise<T>}
 */
function admit(b, turn, fn) {
  const next = (b.admitting.get(turn) ?? Promise.resolve()).then(fn);
  const settled = next.then(
    () => {},
    () => {},
  );
  b.admitting.set(turn, settled);
  settled.then(() => {
    if (b.admitting.get(turn) === settled) b.admitting.delete(turn);
  });
  return next;
}

/**
 * Takes a call into the turn’s queue, or says why not: checked and taken in one step per turn, since the turn’s shims
 * send at once and each would otherwise count the calls waiting before any of the others was taken. 'again' when
 * another shim of the turn sent the same call meanwhile.
 * @param {Broker} b @param {string} k @param {Tool} t @returns {Promise<string>}
 */
const take = (b, k, t) =>
  admit(b, t.turn, async () => {
    if (b.tools.has(k)) return 'again';
    // A read with no Postbox to ask is answered from the snapshot at once, so no limit applies to it: nothing is queued
    // for Postbox, and nothing is written to the journal (settle.md).
    const full = detached(b, t) ? '' : await queueFull(b, t.turn, t.name, t.bytes ?? 0);
    if (!full) b.tools.set(k, t);
    return full;
  });

/** An already answered or queued call sent again after a reconnect. @param {Tool} known */
function answerKnown(known) {
  if (known.route === 'queue') return { ok: true, text: QUEUED_TEXT };
  if (known.result) return { ok: known.result.ok, text: known.result.text };
  if (known.replied)
    return { ok: false, text: `Postbox answered ${known.name} before this host’s daemon restarted, but the answer wasn’t kept. Call it again.` };
  return null;
}

/**
 * Takes a call, records it, and sends it to Postbox.
 * @param {Broker} b @param {string} k @param {Tool} t @param {(ok: boolean, text: string) => void} result
 */
async function queueTool(b, k, t, result) {
  const admitted = await take(b, k, t);
  // Another of the turn’s shims sent the call meanwhile: try again.
  if (admitted === 'again') return 'again';
  if (admitted) {
    b.log(`Turn ${t.turn}’s ${t.name} (${t.id}) was refused: ${admitted}`);
    return result(false, admitted);
  }
  // A read with no Postbox to ask is answered at once and not journaled: a resend reads the snapshot again.
  if (detached(b, t)) return settleOffline(b, t);
  // Written down before the shim hears it, so on restart it replays.
  // Its owner is the key’s hash, so the file never holds the shim’s key (#908).
  t.saved = record(b, t.turn, 'tools', { op: 'call', id: t.id, name: t.name, route: t.route, args: t.args, owner: t.owner, at: t.arrived }).then(
    () => '',
    (e) => unrecorded(t.name, e),
  );
  const saved = await t.saved;
  // The shim waits for a queued call’s answer (#827), so it gets one whatever Postbox did meanwhile: a hello can send
  // the call on, and Postbox answer it, while its record is written. Postbox has it then, and tells its agent of its
  // own refusal at the next turn (server/remote/turns-tools.mjs).
  if (t.route === 'queue' && settled(t)) return result(true, QUEUED_TEXT);
  if (saved) {
    if (b.tools.get(k) === t) b.tools.delete(k);
    // A read answered offline meanwhile has been answered: one result per call.
    return settled(t) ? undefined : result(false, saved);
  }
  if (settled(t)) return; // settled while the call record was written
  if (detached(b, t)) return settleOffline(b, t);
  if (t.route === 'queue') result(true, QUEUED_TEXT);
  // Another Postbox took over while the call was written down (#612): a queued call waits for its own.
  if (otherDriver(b, t.turn)) return t.route === 'ask' ? settleTaken(b, t) : undefined;
  if (t.route === 'read') armReadTimer(b, t);
  sendTool(b, t);
}

/**
 * A call sent again, after a reconnect or by another connection: its kept answer, or a wait if it hasn’t settled. Only
 * the shim that made it gets any of it (#908): any client with a turn’s token can name a call’s id, so another key is
 * refused, and the call doesn’t change. A call no shim owns yet (a record an older daemon wrote) is taken by the first
 * shim to send it, and the take is written down, so a restart doesn’t leave it for anyone again.
 * @param {Broker} b @param {ShimConn} c @param {Tool} known @param {string | undefined} route  the call’s route as sent now
 * @param {(ok: boolean, text: string) => void} result
 */
async function answerResend(b, c, known, route, result) {
  const ownerless = known.owner === undefined;
  if (!takes(known, c))
    return result(false, `Call ${known.id} was made by another connection, so this one gets none of its answer. Call again under a new id.`);
  if (ownerless) await note(b, known.turn, 'tools', { op: 'owner', id: known.id, owner: c.owner });
  if (known.route === 'read' && known.result) return result(known.result.ok, known.result.text); // no wait on a disk
  const saved = await known.saved;
  if (saved) return result(false, saved);
  const ans = answerKnown(known);
  if (ans) return result(ans.ok, ans.text);
  // An open read resent while disconnected: answered from the snapshot through settleOffline, which answers its shim.
  if (route === 'read' && !attachedFor(b, known.turn) && !settled(known)) return void settleOffline(b, known);
}

/** A shim’s tool call. @param {Broker} b @param {ShimConn} c @param {string} turn @param {any} m */
export async function call(b, c, turn, m) {
  const arrived = b.now();
  const result = (ok, text) => c.send('result', { id: m.id, ok, text: cutText(text, REMOTE_LIMITS.replyChars) });
  const no = await refusal(b, turn);
  if (no) {
    result(false, no.text);
    return c.send('error', { code: no.code, message: no.text });
  }
  const route = toolRoute(m.name, m.args);
  if (route === 'host') {
    const r = await readLocal(b, turn, m.name, m.args, false);
    return result(r.ok, r.text);
  }
  const k = key(turn, m.id);
  // Sent again: the kept answer, to its own shim only.
  const known = b.tools.get(k);
  if (known) return answerResend(b, c, known, route, result);
  // The host can’t tell a reconnect of a few seconds from a Postbox that’s closed, so the refusal names both.
  if (route === 'ask' && !b.attached())
    return result(
      false,
      `Postbox isn’t connected to this host, so ${m.name} can’t run. If it’s reconnecting, try again in a few seconds; if it stays this way, Postbox may be closed.`,
    );
  if (route === 'ask' && otherDriver(b, turn)) return result(false, takenOverText(m.name));
  const r = await prepare(b, turn, m.name, m.args);
  if (!r.ok) {
    b.log(`Turn ${turn}’s ${m.name} (${m.id}) was refused: ${r.text}`);
    return result(false, r.text);
  }
  const bytes = toolBytes(turn, m.name, r.args);
  /** @type {Tool} */
  const t = {
    turn,
    id: m.id,
    name: m.name,
    route: /** @type {'queue' | 'ask' | 'read'} */ (route),
    args: r.args,
    replied: false,
    owner: c.owner,
    bytes,
    arrived,
    ...(c.images && PICTURE_TOOLS.has(m.name) ? { images: true } : {}),
  };
  // Another shim took the same id meanwhile: sent again, so answerResend decides whose it is.
  if ((await queueTool(b, k, t, result)) === 'again') return call(b, c, turn, m);
}

/**
 * Postbox’s reply to a call.
 * @param {Broker} b @param {any} m @param {{ fail: (code: string, text: string) => void }} reply
 */
export async function onReply(b, m, reply) {
  const k = key(m.turn, m.id);
  const t = b.tools.get(k);
  // A taken call gets no second answer: dropped at once, not awaited (settle.md §5).
  if (!t || settled(t)) {
    reply.fail('no-tool', `There’s no tool call ${m.id} waiting in turn ${m.turn}.`);
    return;
  }
  // Written down before it’s taken or the shim hears it: an asked call’s answer is kept, with its text, for a
  // shim that sends the call again after the daemon restarts. One that can’t be written leaves the call waiting. Its
  // pictures (#2581) aren’t kept: the kept text says they came only once, and how to have them again.
  const names = (m.images ?? []).map((/** @type {any} */ i) => String(i.name));
  const kept = names.length ? withoutPictures(m.text, names, t.args?.id, { again: true }) : m.text;
  const plain = names.length ? withoutPictures(m.text, names, t.args?.id, { again: false }) : m.text;
  const release = claim(t);
  const why = await written(b, m.turn, 'tools', { op: 'reply', id: t.id, ok: m.ok, ...(t.route === 'ask' || t.route === 'read' ? { text: kept } : {}) }, true);
  release();
  if (why) {
    reply.fail(
      'internal',
      `Postbox’s daemon on this host couldn’t write down the reply to call ${t.id} in turn ${m.turn}, so it wasn’t taken: ${why}. Reply again.`,
    );
    // The link may have dropped during the write: settleOffline saw settled(t) and returned, so settle now (settle.md §5).
    if (!attachedFor(b, t.turn)) {
      if (t.route === 'read') settleOffline(b, t).catch(b.log);
    } else armReadTimer(b, t);
    return;
  }
  t.replied = true;
  t.args = null;
  if (t.timer) {
    b.timers.clearTimeout(t.timer);
    t.timer = undefined;
  }
  if (t.route === 'ask' || t.route === 'read') {
    // Its pictures (#2581) go once, to a connection of its shim that takes them; another gets the kept text, which
    // says they didn’t come.
    t.result = { ok: m.ok, text: kept };
    if (!names.length) toOwner(b, t, 'result', { id: t.id, ok: m.ok, text: m.text });
    else
      for (const s of b.shims.get(t.turn) ?? [])
        if (s.owner === t.owner) s.send('result', s.images ? { id: t.id, ok: m.ok, text: m.text, images: m.images } : { id: t.id, ok: m.ok, text: plain });
  } else if (!m.ok) b.log(`Postbox refused turn ${m.turn}’s ${t.name} (${t.id}): ${m.text}`);
}
