// The tester: a model that plays the person using Postbox. Each step it reads what’s on screen, judges what
// the agents did, reports what’s wrong, and picks the next thing to do. It runs on the claude CLI you’re
// signed in to (no API key), isolated from your own Claude Code settings but for how it signs in, with one tool: Read, for the
// screenshots the runner saves. One Claude Code session per run, resumed each step, so it remembers the run.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { REFUSE_OTHER_SESSIONS } from '../../shared/claude-inbound.mjs';
import { sessionTotal } from './cost.mjs';
import { REVIEW_COMMENTS } from './driver-review.mjs';
import { STOP_AFTER_MAX_S, TESTER_WAIT_S, WAIT_MAX_S } from './turns.mjs';
import { judgePrompt, VISUAL_SCHEMA } from './visual-judge.mjs';

export { unaddressed } from '../../shared/text.mjs';
export { VERIFY_SCHEMA, verifyPrompt } from './verify-prompt.mjs';

/**
 * How the person’s Claude Code signs in, taken from their user settings, so the tester keeps it while it leaves the
 * rest of their setup out (`--setting-sources project`). On a machine that reaches Claude through Bedrock, the
 * credentials come from a command in the user settings (awsCredentialExport, awsAuthRefresh), and the model names
 * from modelOverrides: without them, the tester fell back to the default AWS credentials, whose token had expired,
 * while `claude -p` in a terminal worked. Only those keys, and the sign-in variables of `env`, are kept.
 * @param {{ read?: (path: string) => string, dir?: string }} [opts]  injected by tests
 * @returns {Record<string, unknown>}
 */
export function signInSettings({ dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), read = (p) => readFileSync(p, 'utf8') } = {}) {
  let user;
  try {
    user = JSON.parse(read(join(dir, 'settings.json')));
  } catch {
    return {};
  }
  if (!user || typeof user !== 'object') return {};
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const k of ['awsCredentialExport', 'awsAuthRefresh', 'apiKeyHelper', 'modelOverrides']) if (user[k] !== undefined) out[k] = user[k];
  const env = Object.fromEntries(
    Object.entries(user.env && typeof user.env === 'object' ? user.env : {}).filter(([k]) => /^(?:AWS_|ANTHROPIC_|CLAUDE_CODE_USE_)/.test(k)),
  );
  if (Object.keys(env).length) out.env = env;
  return out;
}
/**
 * `--settings` with the sign-in, when the person’s settings have one, and always the refusal of other sessions’
 * messages: an agent under test runs as the same user, and could otherwise write into the tester’s turn and sway its
 * verdict (#2072). It goes in a file only this user can read, written once per run and removed when the run exits, not
 * inline: an inline value shows in the process list for as long as the tester runs, and `env` can hold a key.
 */
let signInFile;
const signIn = () => {
  if (signInFile === undefined) {
    const dir = mkdtempSync(join(tmpdir(), 'postbox-uat-'));
    signInFile = join(dir, 'settings.json');
    writeFileSync(signInFile, JSON.stringify({ ...signInSettings(), ...REFUSE_OTHER_SESSIONS }), { mode: 0o600 });
    const remove = () => rmSync(dir, { recursive: true, force: true });
    process.once('exit', remove);
    // Ctrl+C or a kill skips 'exit': remove it, then let the signal end the run as it would have, unless the
    // run handles the signal itself (tools/uat/stop.mjs) and exits once it has cleaned up, which runs 'exit'.
    for (const sig of ['SIGINT', 'SIGTERM'])
      process.once(sig, () => {
        remove();
        if (!process.listenerCount(sig)) process.kill(process.pid, sig);
      });
  }
  return ['--settings', signInFile];
};

export const SCHEMA = {
  type: 'object',
  properties: {
    assessment: { type: 'string', description: 'One or two sentences on what the agents just did, judged as the person.' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          category: { enum: ['bug', 'ux', 'agent'] },
          severity: { enum: ['critical', 'high', 'medium', 'low'] },
          component: { type: 'string', description: 'The part of Postbox, such as “agent app”, “form block”, “composer”, “topic thread”.' },
          evidence: { type: 'string', description: 'What you saw: quote the text, or name the screenshot.' },
          expected: { type: 'string', description: 'What a person would have expected instead.' },
          issue: { type: ['integer', 'null'], description: 'The open GitHub issue this is, if it matches one in the list; otherwise null.' },
        },
        required: ['title', 'category', 'severity', 'component', 'evidence', 'expected', 'issue'],
      },
    },
    visual: VISUAL_SCHEMA,
    action: {
      type: 'object',
      properties: {
        type: {
          enum: [
            'send',
            'send_then_stop',
            'thread',
            'thread_reply',
            'act',
            'review',
            'settings',
            'app_click',
            'attach_screenshot',
            'attach_file',
            'full_screen',
            'jobs',
            'wait',
            'stop',
            'agent_panel',
            'profile',
            'members',
            'go_to_needs',
            'conversation',
            'pane',
            'fullscreen',
            'fullscreen_draft',
            'scroll',
            'restore',
            'fault',
            'next_phase',
            'done',
          ],
        },
        text: { type: 'string', description: 'send, send_then_stop, thread, thread_reply, attach_screenshot, attach_file: the message to write.' },
        item: { type: 'string', description: 'thread, act, app_click, attach_screenshot, full_screen: the item label, such as I7.' },
        file: { type: 'string', description: 'attach_file: the file’s name in tests/uat/e2e/attachments/, as the scenario names it.' },
        fills: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, value: { type: 'string' } }, required: ['field', 'value'] } },
        choose: { type: 'array', items: { type: 'string' } },
        button: { type: 'string' },
        pick: { type: 'string', description: 'act: the row to press in the menu that button opens, such as “Revision 2”.' },
        target: {
          type: 'string',
          description:
            'app_click: the visible text to click inside the app. settings, agent_panel, go_to_needs: the agent’s handle. restore: the file’s name. fault: the host.',
        },
        backend: {
          type: 'string',
          description: 'agent_panel: the backend to pick, as the sheet names it (Claude Code, Codex, Kiro CLI, Antigravity CLI).',
        },
        model: { type: 'string', description: 'agent_panel: the model to type into the Model field, such as claude-sonnet-5-5.' },
        add: { type: 'string', description: 'members: the handle of the agent to add to the open conversation.' },
        remove: { type: 'string', description: 'members: the handle of the agent to remove from the open conversation.' },
        effort: { type: 'string', description: 'agent_panel: the effort to pick: low, medium, high, xhigh or max.' },
        mode: { type: 'string', description: 'agent_panel: the permission mode to pick.' },
        shell: { type: 'boolean', description: 'agent_panel: turn the shell tool on or off.' },
        from: {
          enum: ['next', 'rail', 'agents', 'message'],
          description: 'go_to_needs: the global “Next that needs you” button, or where to click the agent’s ring.',
        },
        conversation: {
          enum: ['delete', 'new', 'open'],
          description: 'conversation: delete the one open, start another, or open one by title.',
        },
        at: {
          type: 'string',
          description: 'conversation delete: the time to press the confirm’s Delete, such as a wake’s time less a few seconds, as 2026-11-03T10:45:44Z.',
        },
        agents: { type: 'array', items: { type: 'string' }, description: 'conversation new: the agents in it, by handle.' },
        title: { type: 'string', description: 'conversation new or open: its title.' },
        open: { enum: ['work', 'thread'], description: 'pane: the view to open in the right pane.' },
        by: { enum: ['up', 'down', 'end', 'start'], description: 'scroll: a page up or down, or to the end or the start.' },
        pane: { enum: ['work', 'thread'], description: 'fullscreen: the view to open full screen.' },
        permissions: { type: 'boolean', description: 'settings: also open its permissions panel.' },
        fault: {
          enum: ['kill-ssh', 'kill-daemon', 'remove-postbox', 'stop-runner', 'restart-postbox'],
          description: 'fault, in a run with hosts: what to break; target is the host.',
        },
        seconds: { type: 'integer' },
        verdict: { enum: ['approve', 'request_changes', 'comment'], description: 'review: your verdict.' },
        comments: REVIEW_COMMENTS,
        answer: { enum: ['stop', 'keep'], description: 'jobs: stop the background jobs too, or keep them running.' },
        interrupt: {
          type: 'object',
          description: 'send, thread, act, review: act while the turn this starts is running.',
          properties: {
            after: { type: 'integer', description: 'Seconds to let the agent work first.' },
            do: { enum: ['stop', 'send_now', 'answer', 'fault', 'conversation', 'look', 'scroll'] },
            moves: { type: 'array', items: { enum: ['up', 'down', 'end', 'start'] }, description: 'scroll: 1 to 8 moves in order, each as scroll’s by.' },
            conversation: { enum: ['delete'], description: 'conversation: delete the conversation while its agent works.' },
            jobs: { enum: ['stop', 'keep'], description: 'stop: how to answer if Postbox asks whether to stop background jobs too.' },
            text: { type: 'string', description: 'send_now: the message to send.' },
            fault: {
              enum: ['kill-ssh', 'kill-daemon', 'remove-postbox', 'stop-runner', 'restart-postbox'],
              description: 'fault: what to break while the agent works.',
            },
            target: { type: 'string', description: 'fault: the host, such as host1.' },
            item: { type: 'string', description: 'answer: the block to answer while the agent works, such as I7.' },
            verdict: { enum: ['approve', 'request_changes', 'comment'], description: 'answer, on a review: your verdict.' },
            comments: {
              type: 'array',
              description: 'answer, on a review: comments on lines.',
              items: { type: 'object', properties: { line: { type: 'string' }, text: { type: 'string' } }, required: ['line', 'text'] },
            },
            choose: { type: 'array', items: { type: 'string' }, description: 'answer, on a choice: the options to pick.' },
            button: { type: 'string', description: 'answer, on any other block: the button to press.' },
          },
          required: ['after', 'do'],
        },
      },
      required: ['type'],
    },
  },
  required: ['assessment', 'findings', 'action'],
};

export function systemPrompt({ scenario, issues }) {
  return `You are testing Postbox, a local web app where one person directs several AI agents in conversations. Agents answer with Markdown, with UI blocks (choice, form, table, progress, card, confirm, image, code, review), and with apps they write, which run in a sandboxed frame. Any message can start a topic thread in a side panel, where the agent is a fork of itself at that message.

You play the person: ${scenario.persona}

Work through the scenario’s phases as that person would. Write short, natural messages. Use the product the way it’s meant to be used:
- Answer blocks through their controls, not by typing the answer into the composer.
- When an agent gets something wrong, or you have a side question about something it said, open a topic thread on that message instead of derailing the conversation.
- Try what’s on screen at least once over the run: an app’s Expand button, clicking inside an app, sending something from an app to the agent, attaching a screenshot when you ask about something visual, permission or refusal cards.

Each step you get what changed on screen: items labeled I1, I2… with their visible text, their buttons and fields, and screenshots you can open with the Read tool. You also get each agent’s state, and what the automatic checks found.

Judge every step, and report findings: anything a careful user would call wrong. Say what you expected instead. That includes broken or confusing UI; errors; anything stuck, hidden or unreadable; agents doing the wrong thing, such as asking several questions as prose instead of a form, offering options in prose instead of a choice block, a broken or unreadable app, a claim without a source, or ignoring what you asked. Only report what you saw, with evidence. Report each problem once; don’t repeat a finding you already made. If it matches one of these open issues, give its number:
${issues.map((i) => `#${i.number} ${i.title}`).join('\n') || '(none listed)'}

Then choose one action:
- send {text}: a message in the conversation. To talk to an agent, write its handle with the @, as in “@critic, what’s your biggest concern?”. “critic: …” or the bare name isn’t addressing: a message that @-mentions no agent goes to whichever agent spoke last.
- send_then_stop {text, seconds?}: send a message, wait that many seconds (default 2, at most ${STOP_AFTER_MAX_S}), then press Stop on the active reply. Use this for a deliberate cancellation check. If Postbox asks whether to stop background jobs too, you get its question: answer it with jobs.
- thread {item, text}: reply in a topic thread on that message, which opens it in the right pane.
- thread_reply {text}: reply in the thread that’s open in the right pane. Messages inside the pane have no “Reply in thread” of their own.
- act {item, fills?, choose?, button?, pick?}: use a block or card: fill fields by label, pick options by label, press a button by its text; with pick, a button that opens a menu (a review’s “Revision 4”), then that row of it. A request to add an agent to the room (“Add critic to this conversation?”) is a card: allow it or not with its button.
- review {item, verdict, comments}: answer a review block. Approve only what you’d sign off as it is. Otherwise request changes, with at least one comment on a line saying what to change; comment, with comments, when you only have questions. A thread is one line, “critic on line 12 …”, until it’s opened: act with that line opens it, and then its comments and its buttons show. To answer in a thread that’s there, give the comment its line, or the name its buttons show, instead of a line number; that opens it too. An older revision is read-only, but replying in one of its threads works: you’re back on the newest with the reply in it; to resolve or reopen one, open it, then use act with that button’s full name.
- settings {target, permissions?}: open Settings › Personas and edit that agent (target is its handle), to see what it runs on, its model, permissions and setup; with permissions, also open its permissions panel. You get what they say and their screenshots; they close after.
- agent_panel {target, backend?, model?, effort?, mode?, shell?}: click that agent’s row in the sidebar’s Agents section, which opens its persona sheet in Settings, set what you give (the backend first, which resets the model and effort when the new backend doesn’t run the model), press Save, and close Settings. You get what the sheet said, what it held when saved, whether it saved, and the agent’s row after. It applies from the agent’s next turn.
- profile {fills}: open Settings on your profile (the button with your initials in the top bar), write each fill into the field with that label (Name, Also written as, Preferences, Time zone, Pronouns; an empty value clears it), press Save profile, and close Settings. You get what each field held and what the tab says agents are told.
- members {add?, remove?}: open the room’s form from the button beside the Agents heading, and in its Members list add that agent (its handle) with + or remove it with − and the confirm, then close the form. You get the Members list as it reads after.
- go_to_needs {from, target?}: go to what an agent needs: from next, press the top bar’s “Next that needs you” button; from rail, agents or message, click that agent’s pulsing needs-you ring in its rail row, in its Agents-section row (its name there opens its persona sheet instead), or beside its newest message. You get which item focus landed in, whether it’s on screen, and whether it was outlined.
- conversation {conversation, at?, agents?, title?}: delete deletes the conversation that’s open, through its Manage button and the confirm, as you would, and it’s gone at once; with at (an ISO time at most 5 minutes away), it opens the confirm and presses Delete at that moment, since your own step takes seconds. new starts another conversation in the project with agents, and opens it; open opens one by its title. You get when each happened. To delete while an agent works, give send an interrupt {after, do: conversation, conversation: delete}.
- fault {fault: restart-postbox}: in a run without hosts too, stop Postbox and start it again on the same data, and reload the page.
- pane {open: work|thread, item?}: open Work (its top-bar button) or a thread in the right pane. You get each view’s size.
- fullscreen {pane: work|thread}: open that view full screen, read it, and close it with Escape.
- fullscreen_draft {text}: open the thread full screen, type text into its reply box without sending, and leave full screen. You get whether the draft and the scroll survived.
- scroll {by: up|down|end|start}: scroll the conversation with the keys, as you would: a page up (PageUp) or down (PageDown), to the newest message at the end (End), or to the start (Home). Use it to read back once agents have written, and to come back; to scroll while a reply streams, give an interrupt {after, do: scroll, moves}.
- restore {target}: in Work full screen, restore (or remove) that file, and confirm.
- app_click {item, target}: click something inside that app by its visible text.
- attach_screenshot {item, text}: attach a screenshot of that item, and send it with your message.
- attach_file {file, text}: attach a file the scenario names, from tests/uat/e2e/attachments/, and send it with your message.
- full_screen {item}: press that app’s Expand button.
- jobs {answer}: answer Postbox’s question about an agent’s background jobs, when it’s on screen: stop (“Stop it too”) or keep (“Keep running”).
- wait {seconds}: when an agent is still working (at most ${TESTER_WAIT_S}, or the longest wait the phase asks for, up to ${WAIT_MAX_S}). It ends early once no agent is working, unless the phase asks for that wait.
- stop: press Stop on a reply that is currently working, if one is visible.
- next_phase: when this phase’s goal is met, or blocked after two honest tries.
- done: after the last phase.

Each step also lists what’s waiting on you: blocks that ask you something, review drafts, wake requests, permission cards, failed turns to retry. Answer them before you move to the next phase or finish, as a person clearing “needs you” would: an agent that asked is stuck until you do. If one isn’t on screen, open the thread it’s in.

The run waits for the agents to finish before each step, or until something needs you while one works, such as Stop’s question about background jobs: answer it, or wait, before you give an interrupt. So a step of its own, scroll included, never runs while a reply streams: an interrupt is the only way to act during one. To act while a turn is running, give send, thread, act or review an interrupt {after, do, jobs?, text?, moves?}: once an agent is working, the run lets it work for after seconds, then does it. do is stop, to press Stop (if Postbox asks whether to stop its background jobs too, jobs answers: stop or keep); send_now, to write text and press Send now on it; look, to see the running replies as they are then, a screenshot and their text, pressing nothing; scroll, to make each of moves in order, about a second apart, as scroll’s by does (up, down, end, start), and hear where the view was after each, to page back and forth while a reply streams; or answer, to answer the block item while the agent works, as review (verdict, comments) or act (choose, button) would. Answer a draft that way while its agent is revising it, as a person reading along would.

Scenario: ${scenario.title}
${scenario.summary}${judgePrompt(scenario)}`;
}

/**
 * One-off structured call, in a fresh session (used to verify findings), in the run’s folder. It can Read and Grep there,
 * to check a finding against the run’s records (verifyPrompt). run: a fake spawn, in tests.
 */
export function askOnce({ cwd, model, prompt, schema, budgetUsd = 2, run = spawn }) {
  return new Promise((resolve, reject) => {
    const args = [
      '-p',
      '--output-format',
      'json',
      '--model',
      model,
      '--json-schema',
      JSON.stringify(schema),
      '--tools',
      'Read,Grep',
      '--setting-sources',
      'project',
      ...signIn(),
      '--max-budget-usd',
      String(budgetUsd),
    ];
    const child = run(process.env.POSTBOX_CLAUDE_BIN ?? 'claude', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('error', reject);
    child.on('close', () => {
      try {
        const r = JSON.parse(out);
        // A failed call spent too: its cost goes with the error, for a run budget to count (tools/uat/budget.mjs).
        if (r.is_error || !r.structured_output) return reject(Object.assign(new Error(r.result || 'No answer.'), { cost: r.total_cost_usd ?? 0 }));
        resolve({ value: r.structured_output, cost: r.total_cost_usd ?? 0 });
      } catch {
        reject(new Error(`No answer: ${out.slice(-300)}`));
      }
    });
    child.stdin.end(prompt);
  });
}

/**
 * One tester step’s arguments: its first starts a session with the system prompt, and the rest resume it.
 * @param {{ model: string, session: string|null, system: string, budgetUsd: number }} o
 */
const stepArgs = ({ model, session, system, budgetUsd }) => [
  '-p',
  '--output-format',
  'json',
  '--model',
  model,
  '--json-schema',
  JSON.stringify(SCHEMA),
  '--tools',
  'Read',
  '--setting-sources',
  'project',
  ...signIn(),
  '--permission-mode',
  'default',
  '--max-budget-usd',
  String(budgetUsd),
  ...(session ? ['--resume', session] : ['--system-prompt', system]),
];

/**
 * @param {{ cwd: string, model: string, budgetUsd: number, log: (line: string) => void, run?: typeof spawn }} opts  run: a fake spawn, in tests
 */
export function createTester({ cwd, model, budgetUsd, log, run = spawn }) {
  let session = null;
  let spent = 0;
  const ask = (prompt, system) =>
    new Promise((resolve, reject) => {
      const args = stepArgs({ model, session, system, budgetUsd: Math.max(0.5, budgetUsd - spent) });
      const child = run(process.env.POSTBOX_CLAUDE_BIN ?? 'claude', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', reject);
      child.on('close', () => {
        try {
          const r = JSON.parse(out);
          // The session is resumed every step, so its result’s total is the running one (tools/uat/cost.mjs).
          spent = sessionTotal(spent, r);
          session = r.session_id ?? session;
          if (r.is_error || !r.structured_output) return reject(new Error(r.result || 'The tester gave no answer.'));
          resolve(r.structured_output);
        } catch {
          reject(new Error(`The tester didn’t answer: ${(err || out).slice(-400)}`));
        }
      });
      child.stdin.end(prompt);
    });
  return {
    get spent() {
      return spent;
    },
    async step(prompt, system) {
      try {
        return await ask(prompt, system);
      } catch (e) {
        log(`tester error, retrying once: ${e.message}`);
        return ask(`${prompt}\n\n(Your last answer couldn’t be read. Answer again in the required shape.)`, system);
      }
    },
  };
}
