// Postbox’s tools for a remote turn (#120, server/remote/turns.mjs, the header): the daemon’s `tool` is applied as the
// laptop’s MCP server applies a call (server/mcp.mjs), through the same tools, from toolsFor and the asset tools, and
// answered with `reply`. Each call is an identity, (turn, id), which the daemon sends again after every hello until
// Postbox has answered it: a writing tool’s reply is kept on the session, so its repeat gets the same answer and isn’t
// applied twice, and a reading tool’s repeat runs again (REPEATABLE).

import { LIMITS, REVIEW_IMAGES } from '../../shared/limits.mjs';
import { GONE_TOOLS } from '../../shared/mcp-tools.mjs';
import { REMOTE_LIMITS, takenOverText, toolRoute } from '../../shared/remote-protocol.mjs';
import { cutText } from '../../shared/text-parts.mjs';
import { AgentFileError, stageFiles } from '../agent-files.mjs';
import { noteAnswer, notedTools } from '../empty-reply.mjs';
import { toolFailed } from '../error-words.mjs';
import { pictureInfo } from '../media-check.mjs';
import { keptIfShown } from '../review-files.mjs';
import { isSkipCode } from '../review-skips.mjs';
import { recordedTools } from '../scheduled-wakes.mjs';
import { withUrgent } from '../subagent-end.mjs';
import { closedTo, READ_TOOLS, unsaved } from '../tool-gate.mjs';
import { viewApp } from '../view-app/view-app.mjs';
import { replayNote } from './host/broker-pictures.mjs';
import { linkOf } from './turns-need.mjs';
import { KEPT_REPLY_CHARS, keepReply, keptReplies, key, remoteOf, STOPPED_TEXT, send, sessionOfTurn, unowned } from './turns-shared.mjs';

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns */
/** @typedef {import('./turns-shared.mjs').Live} Live */

/**
 * A tool that only reads (tool-gate.mjs) changes nothing and its answer can be long, so a host’s repeat runs it again
 * rather than its reply being kept: a kept reply is cut to KEPT_REPLY_CHARS, and an asset’s content mustn’t be kept.
 */
const REPEATABLE = READ_TOOLS;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/**
 * view_app for an agent on a host (#417, #2896): its picture goes with the reply’s images, as a review’s do, where the
 * agent’s backend sees a tool’s images and the daemon and the calling shim both carry them.
 * @param {RemoteTurns} rts @param {Live} live @param {boolean} carried @param {any} args
 */
async function viewOnHost(rts, live, carried, args) {
  const turn = /** @type {any} */ (live.rt);
  const seen = rts.rt.adapters.get(rts.rt.personas.forSession(rts.rt.session(live.sessionId))?.backend)?.capabilities?.images === true;
  const endSegment = () => {
    turn.segment = null;
  };
  const { image, ...r } = await viewApp(rts.rt, live.sessionId, args, { threadId: () => turn.threadId, endSegment, images: carried && seen, blind: !seen });
  return image ? { ...r, images: [{ name: `${args?.appId}.png`, ...image }] } : r;
}

/**
 * A reply’s text as its repeat gets it. A kept reply has no picture, so view_app’s says its own went only the first
 * time, and how to take it again. @param {{ args: Record<string, any> }} m @param {string} text @param {{ name: string }[]} [images]
 */
function keptText(m, text, images) {
  if (!images?.length) return cutText(text, KEPT_REPLY_CHARS);
  const names = images.map((i) => i.name);
  const note = replayNote(names, m.args?.appId, { again: true, app: true });
  return `${cutText(text, KEPT_REPLY_CHARS - note.length - 2)}\n\n${note}`;
}

/**
 * A shim tool call: applied through the same tools the laptop’s MCP server uses, and answered with `reply`.
 * @param {RemoteTurns} rts @param {string} hostId @param {{ turn: string, id: string, name: string, args: Record<string, any>, images?: boolean }} m
 */
export async function onTool(rts, hostId, m) {
  const k = key(m.turn, m.id);
  const link = linkOf(rts, hostId);
  const se = sessionOfTurn(rts, m.turn);
  // Read as written: a reply kept behind a held commit still answers the repeat, which isn’t applied again (#623, #439).
  const done = se && keptReplies(remoteOf(rts, se.id)).find((r) => r.turn === m.turn && r.id === m.id);
  if (done) return answerSaved(rts, link, m, done);
  if (rts.applying.has(k)) return;
  const live = rts.byTurn.get(m.turn);
  // A call from a turn that was stopped or has ended is refused, as on the laptop (#126).
  if (!live || live.rt.closed) return refuseEnded(rts, link, se, m);
  rts.applying.add(k);
  let r;
  try {
    r = await applyTool(rts, live, m);
  } finally {
    rts.applying.delete(k);
  }
  // Refused by the write gate: nothing ran, and nothing is kept or told, which would be a write the closed store holds
  // only in memory. An asked call’s agent waits for this reply, so it hears the refusal. A queued call’s agent already
  // heard “sent” once the daemon took it, and the daemon only logs Postbox’s refusal, so it gets no reply: unanswered,
  // it is sent again at the next hello. A review’s files make a call an ask, not queued (toolRoute, #780).
  const queued = toolRoute(m.name, m.args) === 'queue';
  if (r.closed) return queued ? undefined : void send(link, 'reply', { turn: m.turn, id: m.id, ok: false, text: r.text });
  // An urgent note for the agent comes first, as on the laptop (server/mcp.mjs, #229), in an answer it waits for: a
  // queued call’s reply never reaches it (the shim answered once the daemon took it), so its note waits for the next.
  const text = cutText(queued ? r.text : withUrgent(rts.rt, live.sessionId, r.text, live.rt), REMOTE_LIMITS.replyChars);
  // The reply is kept for the daemon’s repeats, which come after a hello until one is heard: a link that drops
  // before it lands mustn’t post a hand-off, or schedule a wake, twice (#439).
  if (!REPEATABLE.has(m.name)) keepReply(rts, live.sessionId, { turn: m.turn, id: m.id, ok: r.ok, text: keptText(m, text, r.images) });
  // A queued call’s agent already has its answer (the shim’s, once the daemon took it), so Postbox’s refusal goes to
  // it at its next turn instead; and so does an update of a review that asked the person nothing, whose answer it
  // would wait for (#2217).
  if (queued && (!r.ok || r.asksNoOne)) {
    const told = `Your ${m.name} call from the host ${r.ok ? 'went' : 'didn’t go'} through: ${cutText(text, 2000)}`;
    // One whose agent must answer it wakes it, or it would end its turn believing someone was asked (#1613).
    if (r.wakes) wakeRefused(rts, live, m, told);
    else rts.rt.sessions.tell(live.sessionId, told);
  }
  // What an update left out, whose agent read “sent” (designs/architecture/review-updates.md, “What the author is told”).
  else if (queued && r.left)
    rts.rt.sessions.tell(live.sessionId, `Your ${m.name} call from the host went through, but not all of it: ${cutText(r.left, 2000)}`);
  // The pictures of a read_message (#2581, #2896) or a view_app, for a backend that sees a tool’s images: sent with the
  // reply, never kept with it. A repeated read reads them again (REPEATABLE), and a repeated view_app says they’re
  // missing (keptText). Only to a daemon that said its shim takes them (the tool’s `images`), which an older one never does.
  const images = r.ok && !queued && m.images === true && r.images?.length ? r.images : undefined;
  return answerSaved(rts, link, m, { ok: r.ok, text: text || (r.ok ? 'Done.' : 'It failed.'), images, ...(r.saves ? { saves: true } : {}) });
}

/**
 * A queued call’s refusal that its agent must act on, as an entry that starts its next turn. By the call’s turn and id,
 * so a host that sends it again leaves one. @param {RemoteTurns} rts @param {Live} live @param {{ turn: string, id: string }} m @param {string} text
 */
const wakeRefused = (rts, live, m, text) =>
  rts.rt.delivery.send({
    sessionId: live.sessionId,
    threadId: live.rt.threadId,
    source: 'check',
    text: 'Your review wasn’t shown',
    message: { kind: 'notice', text },
    retryId: `host-refusal ${m.turn} ${m.id}`,
  });

/**
 * Answers a call once what it wrote, and the reply kept for its repeats, are on disk (tool-gate.mjs, unsaved). When they
 * can’t be, an asked call’s agent is told. A queued one gets no reply, as one the write gate refuses: the host drops a
 * call once it’s answered, so unanswered, it sends it again.
 * @param {RemoteTurns} rts @param {any} link @param {{ turn: string, id: string, name: string, args: Record<string, any> }} m
 * @param {{ ok: boolean, text: string, images?: { name: string, mimeType: string, data: string }[], saves?: boolean }} r  images: the
 *   pictures of a read_message (#2581, #2896) or a view_app; saves: a read that wrote what its answer promises (tool-gate.mjs)
 */
async function answerSaved(rts, link, m, { ok, text, images, saves }) {
  const lost = await unsaved(rts.rt, m.name, { saves });
  if (!lost) send(link, 'reply', { turn: m.turn, id: m.id, ok, text, ...(images ? { images } : {}) });
  // A read still gives what it read, with why its promise may not hold.
  // Its pictures go with it, as a read here keeps them (mcp.mjs, answerOf): only its ask may not hold.
  else if (READ_TOOLS.has(m.name))
    send(link, 'reply', { turn: m.turn, id: m.id, ok, text: cutText(`${text}\n\n${lost}`, REMOTE_LIMITS.replyChars), ...(images ? { images } : {}) });
  else if (toolRoute(m.name, m.args) !== 'queue') send(link, 'reply', { turn: m.turn, id: m.id, ok: false, text: lost });
}

/**
 * A call from a turn Postbox no longer runs, after a stop or its end, is refused. A queued call’s agent heard “sent”
 * from the shim once the daemon took it, so the refusal waits for its next turn as a notice entry, when Postbox knows
 * the agent. A turn Postbox doesn’t know may be another Postbox’s, from before a takeover (#612): its asked call hears
 * that, and its queued call is left unanswered, since an answer would drop it from the host before its own Postbox is back.
 * @param {RemoteTurns} rts @param {any} link @param {any} se  the turn’s session, if known
 * @param {{ turn: string, id: string, name: string, args: Record<string, any> }} m
 */
function refuseEnded(rts, link, se, m) {
  const queued = toolRoute(m.name, m.args) === 'queue';
  const other = unowned(rts, se, m.turn);
  if (other && queued) return;
  send(link, 'reply', { turn: m.turn, id: m.id, ok: false, text: other ? takenOverText(m.name) : STOPPED_TEXT });
  if (!se || !queued) return;
  const text = `Your ${m.name} call from the host didn’t go through: ${STOPPED_TEXT}`;
  // By the call’s turn and id, so a host that sends it again, unanswered, leaves one notice (Delivery’s retryId).
  const retryId = `host-refusal ${m.turn} ${m.id}`;
  rts.rt.delivery.send({ sessionId: se.id, threadId: se.threadId, source: 'notice', text, retryId }, { wake: false });
}

/** @param {RemoteTurns} rts @param {Live} live @param {{ name: string, args: Record<string, any>, images?: boolean }} m @returns
 {Promise<{ ok: boolean, text: string, closed?: boolean, asksNoOne?: boolean, wakes?: boolean, left?: string, saves?: boolean, images?: { name: string, mimeType: string, data: string }[] }>} */

async function applyTool(rts, live, m) {
  // The asset tools and view_app are their own modules’, beside the runtime’s tools and noted and recorded as they are,
  // as server/mcp.mjs adds them (#417); the asset tools take text only here, since a path names a file on the host.
  const own = { ...rts.rt.assets.tools(live.sessionId, live.rt, { onHost: true }), view_app: (a) => viewOnHost(rts, live, m.images === true, a) };
  // A read returns a review’s or a message’s pictures as images only where the daemon and the calling shim both carry them (#2581, #2896).
  const tools = { ...rts.rt.toolsFor(live.sessionId, live.rt, { hostImages: m.images === true }), ...recordedTools(rts.rt, live.rt, notedTools(live.rt, own)) };
  if (Object.hasOwn(GONE_TOOLS, m.name)) return { ok: false, text: GONE_TOOLS[m.name] };
  if (!Object.hasOwn(tools, m.name)) return { ok: false, text: `There’s no tool called “${m.name}”.` };
  // The one write gate, as for a local turn's call (server/tool-gate.mjs): while the store is closed, a write is refused.
  const closed = closedTo(rts.rt, m.name);
  if (closed) return { ok: false, text: closed, closed: true };
  try {
    // show_app’s and update_app’s files, and a review block’s (#780), were read on the host (the broker), and come as base64.
    const app =
      m.name === 'show_app' || m.name === 'update_app'
        ? await appFiles(rts, m.args)
        : await rts.rt.assets.blockFiles(live.sessionId, m.name, m.args, { threadId: live.rt.threadId, opens: hostFiles() });
    const r = await keptIfShown(app, (given) => refusedLate(rts, live, m.name, app.args) ?? tools[m.name](app.args, given));
    return {
      ok: !(r.ok === false && !r.waiting),
      asksNoOne: r.asksNoOne === true,
      wakes: r.wakes === true,
      left: r.left,
      saves: r.saves === true,
      // read_message’s pictures (#2581, #2896) and view_app’s, which answerSaved sends with the reply.
      ...(Array.isArray(r.images) && r.images.length ? { images: r.images } : {}),
      text: r.results ? JSON.stringify(r.results) : String(r.message ?? ''),
    };
  } catch (e) {
    // As a local call’s (server/mcp.mjs): only what Postbox wrote for agents passes on (#732).
    return { ok: false, text: e instanceof AgentFileError ? e.message : toolFailed(m.name, e) };
  }
}

/**
 * The refusal of a call whose turn was stopped, or the store closed, while its files were stored, as its tool’s answer,
 * or null. The tool didn’t run, so a call refused while its turn runs is noted here, as the tool would be: the agent
 * went on after any ending reaction, as on the laptop (server/mcp.mjs, refusedLate, #2780).
 * @param {RemoteTurns} rts @param {Live} live @param {string} name @param {Record<string, any>} args  what Postbox read for it
 */
function refusedLate(rts, live, name, args) {
  if (live.rt.closed) return { ok: false, message: STOPPED_TEXT };
  const closed = closedTo(rts.rt, name);
  if (!closed) return null;
  const r = { ok: false, message: closed };
  noteAnswer(live.rt, name, r, args);
  return r;
}

/**
 * An app’s data files from the host: [{ name, base64 }], stored as the laptop stores the ones it reads (appFiles).
 * @param {RemoteTurns} rts @param {Record<string, any>} args
 */
async function appFiles(rts, args) {
  const { files, ...rest } = args ?? {};
  if (files === undefined) return { args: rest };
  const fail = (/** @type {string} */ text) => Object.assign(new Error(text), { userMessage: text });
  if (!Array.isArray(files)) throw fail('files is a list: [{ name?, path }].');
  if (files.length > LIMITS.appFiles) throw fail(`An app carries up to ${LIMITS.appFiles} data files.`);
  if (!rts.rt.blobs) throw fail('This Postbox can’t store files.');
  /** @type {{ name: string, buf: Buffer }[]} */
  const read = [];
  for (const f of files) {
    const name = String(f?.name ?? '');
    if (!FILE_NAME.test(name)) throw fail(`“${name}” can’t name a file: use letters, digits and - _ . (up to 64).`);
    if (read.some((x) => x.name === name)) throw fail(`Two files are named “${name}”.`);
    if (typeof f.base64 !== 'string' || f.base64.length % 4 || !BASE64.test(f.base64)) throw fail(`The file “${name}” didn’t arrive whole from the host.`);
    const buf = Buffer.from(f.base64, 'base64');
    if (buf.length > LIMITS.appFileBytes) throw fail(`The file “${name}” is over the limit for an app’s data file.`);
    read.push({ name, buf });
  }
  // Staged, as a local call’s are: kept only once a version holds them (#1702).
  return { args: rest, ...(await stageFiles(rts.rt.blobs, read)) };
}

/**
 * How a review’s files from a host are opened, for one call: each whole, since its bytes came in the call, and a picture,
 * up to REVIEW_IMAGES.reviewImagesBytes together. @returns {import('../review-files.mjs').Opens}
 */
function hostFiles() {
  let together = 0;
  return async (f, what, use) => {
    const buf = hostFile(f, REVIEW_IMAGES.reviewImageBytes, what);
    if (together + buf.length > REVIEW_IMAGES.reviewImagesBytes) throw new AgentFileError(`With ${what}, they’re over the limit together.`, 'together');
    const chunks = async function* () {
      yield buf;
    };
    const taken = await use({ size: buf.length, chunks, unchanged: async () => true }, pictureInfo);
    if ('file' in taken) together += buf.length;
    return taken;
  };
}

/**
 * A review block’s file as the host’s broker sent it, { name, path, base64 } (#780): its bytes, for storeReviewFiles
 * to check as it checks a local agent’s. One the host couldn’t read comes as { name, path, skip }, a code for why
 * (#2219). The string is bounded before it’s decoded: no longer than max bytes take in base64, a multiple of 4 and
 * only the alphabet, so a host can’t make Postbox decode more than one image.
 * @param {any} f @param {number} max @param {string} what  “the file “a.png””
 */
function hostFile(f, max, what) {
  if (isSkipCode(f?.skip)) throw new AgentFileError(`The host couldn’t read ${what}.`, f.skip);
  const over = new AgentFileError(`${what} is over its limit as it came from the host.`, 'over');
  const s = f?.base64;
  if (typeof s === 'string' && s.length > 4 * Math.ceil(max / 3)) throw over;
  if (typeof s !== 'string' || s.length % 4 || !BASE64.test(s)) throw new AgentFileError(`${what} didn’t arrive whole from the host.`, 'cut');
  const buf = Buffer.from(s, 'base64');
  if (buf.length > max) throw over;
  return buf;
}
