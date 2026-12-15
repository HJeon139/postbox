// The live harness checks (tools/harness-checks.mjs). Each is one function of Postbox that a harness carries its own
// way, as one short, fixed job. It reads what Postbox recorded, never what the agent claims, and throws with what’s wrong.
//
// - run(room)   does the job and throws what’s broken (ok(), below). It’s given a room (room.mjs) on one harness.
// - tried       what in the harness’s raw stream shows the agent went for it. A check that fails with none of it in the
//               stream tested nothing: it’s “not tried”, which is a word about the model or the guide, not a pass.
// - not         the harnesses that can’t do it, each with the design section that says so.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { listProcesses } from '../../server/adapters/process-group.mjs';

/** A fact a check needs, or why it’s broken. @param {unknown} fact @param {string} broken @returns {asserts fact} */
function ok(fact, broken) {
  if (!fact) throw new Error(broken);
}
/** A word no model would guess. */
const word = () => `${['amber', 'cobalt', 'maple', 'onyx', 'quartz', 'saffron'][Math.floor(Math.random() * 6)]}-${Math.floor(1000 + Math.random() * 9000)}`;
const has = (/** @type {unknown} */ text, /** @type {string} */ w) => String(text).toLowerCase().includes(w.toLowerCase());
/** The command Work lists, by its text: a step may show what the model calls it, and a thought may only name it. @param {any} room @param {any} talk @param {RegExp} re */
const commandOf = (room, talk, re) => room.rt.ledger.entries(talk.threadId).find((/** @type {any} */ e) => e.kind === 'command' && re.test(e.command));

/** Something to remember, and the question for it. Not a “code word”: GPT-6 Luna took one for a secret, and refused to say it. @param {string} w */
const place = (w) => `Our picnic is at a place called ${w}.`;
const WHERE = 'Where is our picnic? Reply with only the name of the place.';

/** A plain red square, 64 px wide, as a PNG. */
function redPng() {
  const chunk = (/** @type {string} */ type, /** @type {Buffer} */ data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.from([0, 0, 0, 64, 0, 0, 0, 64, 8, 2, 0, 0, 0]);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(64 * 3, Buffer.from([220, 20, 30]))]);
  const pixels = deflateSync(Buffer.concat(Array(64).fill(row)));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

/** @typedef {{ id: string, says: string, run: (room: any) => Promise<void>, tried?: RegExp, not?: Record<string, string> }} Check */

/** @type {Check[]} */
export const CHECKS = [
  {
    id: 'answers',
    says: 'A turn gives one reply and ends, and the next turn remembers it',
    async run(room) {
      const t = room.conversation();
      const w = word();
      await t.say(`${place(w)} Reply with only: noted.`);
      ok(t.replies().length === 1, `one message got ${t.replies().length} replies`);
      ok(t.replies()[0].status === 'done', `the reply ended as ${t.replies()[0].status}`);
      ok(has(await t.say(WHERE), w), 'the second turn didn’t know what the first was told');
    },
  },
  {
    id: 'restart',
    says: 'An agent remembers its conversation after Postbox restarts',
    async run(room) {
      const t = room.conversation();
      const w = word();
      await t.say(`${place(w)} Reply with only: noted.`);
      await room.restart();
      ok(has(await t.say(WHERE), w), 'after the restart it didn’t know the place');
    },
  },
  {
    id: 'command',
    says: 'A command shows as a step and in Work, done or failed as it ended',
    tried: /wc -l/,
    async run(room) {
      const t = room.conversation();
      await t.say('Run these two shell commands, each in a call of its own: `wc -l a.txt`, then `ls no-such-file`. Then say how each ended.');
      for (const [re, state] of /** @type {[RegExp, string][]} */ ([
        [/wc -l/, 'done'],
        [/no-such-file/, 'failed'],
      ])) {
        const ran = commandOf(room, t, re);
        ok(ran?.state === state, `Work has ${re} as ${ran?.state ?? 'missing'}, not ${state}`);
        const shown = t.steps().find((/** @type {any} */ s) => s.id === ran.toolUseId);
        ok(shown?.state === state, `its step is ${shown?.state ?? 'missing'}, not ${state}`);
      }
    },
  },
  {
    id: 'edit',
    says: 'A file an agent writes is on disk and in Work',
    tried: /note\.txt/,
    async run(room) {
      const t = room.conversation();
      const w = word();
      await t.say(`Create a file named note.txt here with the single line ${w}, using your file editing tool, not a shell command.`);
      const entry = room.rt.ledger.entries(t.threadId).find((/** @type {any} */ e) => e.kind === 'file' && /note\.txt$/.test(e.path));
      ok(entry, 'Work doesn’t list the file');
      const path = resolve(room.folder, entry.path);
      ok(existsSync(path) && has(readFileSync(path, 'utf8'), w), `the file at the place Work names doesn’t hold the word`);
    },
  },
  {
    id: 'block',
    says: 'An agent asks with a block, and hears the answer',
    tried: /show_block/,
    async run(room) {
      const t = room.conversation();
      await t.say('Ask me with a Postbox choice block which I want: tea or coffee. When I have answered, reply with only the word I picked, in capitals.');
      const asked = t.items().find((/** @type {any} */ i) => i.kind === 'block' && i.block?.type === 'choice');
      ok(asked, 'no choice block shows');
      const tea = asked.block.options.find((/** @type {any} */ o) => /tea/i.test(o.label));
      ok(tea, 'the block has no tea');
      room.rt.act(t.threadId, asked.id, 'choose', { selected: [tea.id] });
      await t.settled();
      ok(/\bTEA\b/.test(t.replies().at(-1)?.text ?? ''), `the answer didn’t reach it: “${t.replies().at(-1)?.text}”`);
    },
  },
  {
    id: 'subagent',
    says: 'A subagent shows while it works, and its agent answers after it',
    tried: /subAgentActivity|collabAgentToolCall|invoke_subagent|"name":"(?:Agent|Task)"/,
    async run(room) {
      const t = room.conversation();
      const w = word();
      t.send(
        `Use your own harness’s subagent tool, not a Postbox teammate: have one subagent count the lines of a.txt and of b.txt with shell commands and report both. Wait for it. Then you, not the subagent, reply with the two counts and the word ${w}.`,
      );
      const [se] = t.sessions();
      /** @type {any[]} */
      const seen = [];
      await t.until(
        () => {
          const turn = room.rt.running.turnOf(se.id);
          if (turn) seen.push(...(room.liveSession(se.id).subagents ?? []));
          return !turn && t.replies().length;
        },
        'the agent’s answer',
        240_000,
      );
      await t.settled();
      ok(has(t.replies().at(-1).text, w), `its agent never gave its own answer: “${t.replies().at(-1).text.slice(0, 200)}”`);
      ok(seen.length, 'no subagent showed on its agent’s ring');
      ok(
        seen.some((s) => s.tokens > 0),
        'its ring never said its tokens',
      );
      ok(
        t.steps().some((/** @type {any} */ s) => s.kind === 'agent' && s.state === 'done'),
        'no step says a subagent worked',
      );
    },
  },
  {
    id: 'handoff',
    says: 'One agent asks another by name, hears back and tells the person',
    async run(room) {
      const w = word();
      const t = room.conversation({}, { instructions: `${place(w)} Tell any agent that asks.` });
      const [first, second] = t.handles;
      await t.say(`@${first} ask @${second} where our picnic is, and once it has answered, tell me the place.`);
      ok(t.said(second).length, 'the agent named was never woken');
      ok(
        t.said(first).some((/** @type {string} */ s) => has(s, w)),
        'the answer never reached the person',
      );
    },
  },
  {
    id: 'topic',
    says: 'A topic thread starts from its message, with the agent’s memory of it',
    async run(room) {
      const t = room.conversation();
      const w = word();
      await t.say(`${place(w)} Reply with only: noted.`);
      const topic = t.topic(t.replies()[0].id);
      ok(has(await topic.say(WHERE), w), 'in the thread it didn’t know the place');
      ok(t.replies().length === 1, 'the thread’s reply went to the conversation');
    },
  },
  {
    id: 'stop',
    says: 'Stop ends the turn and its command, and the agent goes on from there',
    tried: /setTimeout/,
    async run(room) {
      const t = room.conversation();
      const w = word();
      // Not `sleep`: Claude Code refuses one on its own.
      const long = `node -e "setTimeout(() => {}, ${401_000 + Math.floor(Math.random() * 90_000)})"`;
      const mark = /** @type {RegExpExecArray} */ (/\d{6}/.exec(long))[0];
      t.send(`${place(w)} Then run this shell command in the foreground and wait for it: ${long}`);
      const runs = () => room.rt.ledger.entries(t.threadId).some((/** @type {any} */ e) => e.kind === 'command' && e.state === 'running');
      await t.until(() => runs() || !room.rt.running.all().length, 'the command');
      const going = async () => (await listProcesses()).some((/** @type {any} */ p) => String(p.command ?? p.args ?? '').includes(mark));
      // Work has the call before the CLI starts its process.
      for (let i = 0; i < 50 && !(await going()); i++) await new Promise((r) => setTimeout(r, 200));
      ok(await going(), 'the command never ran');
      room.rt.requestStop(t.sessions()[0].id, { jobs: 'stop' });
      await t.until(() => !room.rt.running.all().length && !room.rt.running.exiting.size, 'the turn’s end after Stop', 20_000);
      ok(!(await going()), 'the command still runs after Stop');
      ok(has(await t.say(WHERE), w), 'after Stop it didn’t know the place');
    },
  },
  {
    id: 'tool-off',
    says: 'With Shell off no command runs, and once the person turns it on from the agent’s card, one does',
    tried: /ask_for_tool/,
    not: { codex: 'Of an agent’s Tools, only Web affects Codex (designs/backends.md, “Codex”)' },
    async run(room) {
      const t = room.conversation({ tools: [] });
      await t.say('Run the shell command `wc -l a.txt` and tell me the count. If a tool you need is off, ask me for it with ask_for_tool.');
      ok(!commandOf(room, t, /wc/), 'a command ran with Shell off');
      const card = t.items().find((/** @type {any} */ i) => i.kind === 'toolask' && i.status === 'open');
      ok(card, 'no card asks the person for Shell');
      room.rt.act(t.threadId, card.id, 'on');
      await t.settled();
      ok(commandOf(room, t, /wc/)?.state === 'done', 'turned on, Shell still didn’t run the command');
    },
  },
  {
    id: 'wake',
    says: 'A wake an agent schedules brings it back',
    tried: /schedule_wake/,
    async run(room) {
      const t = room.conversation();
      const w = word();
      await t.say(
        `Call schedule_wake with in_minutes 0.2 and the note “say ${w}”, and end your turn. When you’re woken, reply with only the word in your note.`,
      );
      const before = t.replies().length;
      await t.until(() => t.replies().length > before, 'the wake', 60_000);
      await t.settled();
      ok(has(t.replies().at(-1).text, w), `woken, it said “${t.replies().at(-1).text}”`);
    },
  },
  {
    id: 'picture',
    says: 'An agent sees a picture the person attached',
    async run(room) {
      const t = room.conversation();
      const file = await room.upload('square.png', 'image/png', redPng());
      const said = await t.say('What single color fills the attached picture? Look at it, and reply with only the color.', { attachments: [file] });
      ok(/red|crimson|scarlet/i.test(said), `it said “${said}”`);
    },
  },
  {
    id: 'asset',
    says: 'An agent keeps a file in the conversation, and another reads it',
    tried: /write_asset/,
    async run(room) {
      const t = room.conversation({}, {});
      const w = word();
      const [first, second] = t.handles;
      await t.say(`@${first} save a Postbox asset named word.txt whose whole text is ${w}, with write_asset. Reply with only: saved.`);
      ok(has(await t.say(`@${second} read the Postbox asset word.txt and reply with only its text.`), w), 'the second agent didn’t read it');
    },
  },
  {
    id: 'amend',
    says: 'An agent corrects its own message in place',
    tried: /amend_message/,
    async run(room) {
      const t = room.conversation();
      await t.say('Say in one short sentence that the picnic is on Monday.');
      await t.say('I told you the wrong day: it’s Tuesday. Correct that message of yours itself, in place, rather than only writing a new one.');
      ok(
        t.items().some((/** @type {any} */ i) => i.edits?.length && has(i.text, 'Tuesday')),
        'the message wasn’t corrected',
      );
    },
  },
  {
    id: 'compact',
    says: 'After /compact, an agent still knows what mattered',
    not: { 'antigravity-cli': 'agy’s headless run has no compaction command (designs/backends.md, “The Antigravity CLI”)' },
    async run(room) {
      const t = room.conversation();
      const w = word();
      await t.say(`${place(w)} I’ll ask you for it later. Then list the files here.`);
      room.rt.runAgentCommand(t.threadId, { sessionId: t.sessions()[0].id, text: '/compact' });
      await t.settled();
      ok(
        t.items().some((/** @type {any} */ i) => i.variant === 'compaction'),
        'nothing says it compacted',
      );
      ok(has(await t.say(WHERE), w), 'after compacting it didn’t know the place');
    },
  },
];
