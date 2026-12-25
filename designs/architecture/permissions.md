# Permissions: a card in the thread, and an explicit mode

Part of [the architecture](../architecture.md).

**Decision.** Each persona has a permission mode: auto (the default), ask, accept edits, or run everything. Postbox doesn’t judge calls itself: in auto it adds no ask rules of its own (harness first: [agent-setup.md](agent-setup.md), “Writes outside Postbox”, and intent.md’s principle 8), so a card comes only when the harness asks. In auto mode, Claude Code’s classifier approves routine actions and sends what it can’t decide to the same place ask mode does: a card in the thread that shows the exact command, while the call waits for your answer:
- **Claude Code:** through `--permission-prompt-tool`, an MCP tool that doesn’t return until you answer, for up to 25 hours (`POSTBOX_TIMEOUT_MS`, [#217](https://github.com/HJeon139/postbox/issues/217)). That’s the timeout Postbox gives its MCP server, so Claude Code waits that long for the call. The card expires a minute sooner (`CARD_WAIT_MS`, [`server/permission-cards.mjs`](../../server/permission-cards.mjs)), saying how long it waited ([#220](https://github.com/HJeon139/postbox/issues/220)): Claude Code’s clock starts when it sends the call and the card’s only when the call arrives, so with the same length the card could still take an answer after Claude Code had stopped waiting for it. The other real backends (Kiro, Codex, Antigravity) declare `capabilities.promptTool: false`: they aren’t offered the tool, and a call to it is refused at once. The backend is the one the turn started on, so a persona moved mid-turn doesn’t cut off the running CLI’s prompts.

```mermaid
sequenceDiagram
  participant A as Agent (Claude Code)
  participant M as Postbox MCP
  participant R as Runtime
  participant Y as You
  A->>M: permission_prompt(Bash, "rm -rf build", tool_use_id)
  M->>R: claim the call the stream showed with that tool_use_id
  alt no such call, another name or input, or claimed already
    R-->>M: deny with why, and a line for you
  else the first claim of the call, as the stream showed it
    R->>Y: card in the thread, agent needs you
    Y->>R: Allow, Always allow, Edit, or Don't allow (with a reason)
    R-->>M: allow (with updatedInput or updatedPermissions), or deny with a message
  end
  M-->>A: behavior allow / deny
  Note over R: Stop, the turn ending, or 25 hours unanswered answers deny and marks the card expired
```

## A prompt counts only for a call its stream showed

From [#353](https://github.com/HJeon139/postbox/issues/353) and [#665](https://github.com/HJeon139/postbox/issues/665). The turn’s token is in the CLI’s arguments (`--mcp-config`), so a command the agent runs can post `permission_prompt` too, with any tool and input. So before a rule, the write judge and its budget, or a card sees a prompt, [`server/prompt-claim.mjs`](../../server/prompt-claim.mjs) claims the call it names, for the laptop’s prompts and a host’s alike:
- **The binding rule.** Its `tool_use_id` is one the turn’s stream showed as a `tool_use`, the agent’s own or a subagent’s, still without a result; its `tool_name` is that call’s, exactly; its `input` is deep-equal to the call’s, whatever the key order (a recorded Edit’s prompt orders its keys unlike its stream, [`permission-edit-prompts.json`](../../tests/fixtures/claude-code/permission-edit-prompts.json)); and it’s the first claim of that call. Anything else is refused at once with a deny in the CLI’s shape, and the person sees a line that names the stream’s call, never anything the prompt said. The card draws the stream’s name and input, and who asks; the prompt’s `permission_suggestions` are never read, so Always allow is Postbox’s own rule for the stream’s call.
- **The hold.** The CLI can ask before Postbox has read the call’s line, so a prompt for an ID not seen yet waits for that line, at most `PROMPT_CALL_WAIT_MS` (5 s), and at most `PROMPT_HOLDS_MAX` (8) wait in a turn: one more is refused at once. On a host, while the stream is still being read up to where the host has it (a replay after a restart or a reconnect), the 5 s wait starts once the read has caught up, and the wait ends `PROMPT_REPLAY_WAIT_MS` (60 s) after the prompt first came, whatever the read does. A prompt the host ends while it waits gets no card ([`shared/limits.mjs`](../../shared/limits.mjs)).
- **On a host,** the daemon names each prompt itself (its `entry`), and Postbox tells a resend from another prompt by that, never by the shim’s ID. The shim’s prompt IDs are random, and the daemon sends an answer only to the connections of the shim that asked, which it knows by the key in its hello ([remote-hosts.md](remote-hosts.md), “Postbox’s tools on the host: a stdio shim”).
- **Antigravity’s prompts come from Postbox’s own hook** (`capabilities.promptHook`, [#907](https://github.com/HJeon139/postbox/issues/907)). agy gives the hook the call’s conversation and step (`conversationId`, `stepIdx`), which are what the stream names the call by, so the hook’s `tool_use_id` is the stream’s, `agy-<conversation>-<step>`, held and claimed once like any other. The hook’s prompt isn’t the stream’s call, though: it asks about a read’s path outside the agent’s folders, where the stream shows a search, and adds agy’s summary of a command. So the card is the adapter’s `promptCard` ([`agy-prompt-card.mjs`](../../server/adapters/agy-prompt-card.mjs)), made from the stream’s raw call (agy’s tool name and parameters) as the hook’s rules would make it, and the prompt counts only when it agrees: its tool, and each value the call decides. The card takes nothing else from the prompt: a command’s card is its command, with the hook’s warning when it names Antigravity’s own files, not agy’s summary; a read’s card names every path the call does, so allowing it, or a saved readable folder, covers each; an edit that names two files gets no card; and any other tool’s card is its parameters as the stream showed them, so a prompt with a key the stream didn’t show gets none, and the call is denied: the stream can leave out what will run, such as what a browser call types. agy’s stream also cuts a long text at 512 characters and ends it with “…”, where the hook gets the whole. A prompt that begins with all the stream showed and goes on agrees with it, and the card shows the whole, its warning included ([#2357](https://github.com/HJeon139/postbox/issues/2357)). A copy that begins alike and ends another way gains nothing: the call is claimed once, so the hook’s own prompt is refused and the call denied. What the hook decides from the files where agy runs and the mode the turn started in, which path to ask about and whether to ask at all, isn’t the call’s to say, so it isn’t checked. A recorded hook event and the stream of the same call are the fixtures ([`hook-event.json`](../../tests/fixtures/antigravity-cli/hook-event.json), [`hook-stream.jsonl`](../../tests/fixtures/antigravity-cli/hook-stream.jsonl)).
- **What it leaves:**
  - A PreToolUse hook that rewrites a call’s input, an organization’s managed one included, makes the CLI’s own prompt differ from the call. It fails closed: no card, the call is denied, and the line names the keys that differ.
  - A copy that takes a real call’s ID and input from the transcript, and claims first, gets nothing beyond that call: its card shows exactly the stream’s call. The CLI’s own prompt is then refused, visibly, so the call is denied.
  - A flood that keeps 8 prompts waiting can get a genuine prompt that came before its own line refused at once, visibly.
  - On Antigravity, a copy that takes a real call’s step and claims first gets the same card the hook’s own prompt would, and the hook’s prompt is then refused, so the call is denied. A read that names a path in the agent’s folders beside one outside gets a card for both, where the hook asked about the outside one alone: a saved readable folder answers it only when it holds both, and the card offers no folder of its own, as for any read of two paths.
  - A call of a tool Postbox has no words for, whose stream line shows fewer parameters than agy gives its hook, is denied in Ask me rather than asked about, until its card can show what will run.
  - Antigravity’s hold rests on agy writing a call’s line before its hook asks, which a recorded turn shows: the line came 38 ms before the hook started, and the call’s end only once the hook answered, 3 s later ([`hook-timing.json`](../../tests/fixtures/antigravity-cli/hook-timing.json)). A subagent’s calls aren’t recorded yet: if agy’s hook names a step its parent’s stream doesn’t show, that prompt is refused, so the call is denied.
  - A host on an older Postbox names no entry and sends each answer to every connection of a turn, until it’s installed again with this version.
  - A shim’s key is what tells it from another client of its turn. It’s in no file and no argument: the shim process holds it in memory and sends it only to the daemon, which keeps its hash. But a command the agent runs is the turn’s own user, who can read what that user’s processes and files hold (a debugger, or `/proc` where the system allows it), so one that finds a key can speak as that shim: get its results, end its prompts, or take its IDs. The key keeps out a client that has only the turn’s token, not the same user ([#908](https://github.com/HJeon139/postbox/issues/908)).
- **Antigravity’s own files are refused to its edit tools, its notes aren’t.** The hook refuses an edit of Postbox’s plugin, the hook’s code and `~/.gemini/antigravity-cli`, whatever the mode. The agent’s own notes, `brain/<its conversation>/`, are a folder of its own, as its working folder is: a helper was refused a note in its scratch folder there. What agy generates in it (`.system_generated`), another conversation’s notes and a link or `..` out of it stay refused.

## What it rests on

- **The mode is always passed.** Left out, Claude Code would take `permissions.defaultMode` from your own settings, or `auto`, and an agent you set to ask could stop asking.
- **Every permission tool call is a blocking call, and the only one.** All other Postbox tools return at once. A blocked call must always end, so Stop, the end of a turn and the card’s wait (`CARD_WAIT_MS`, a minute short of `POSTBOX_TIMEOUT_MS`) release it with a no.
- **Agents start in their project’s root folder**, as [intent.md](../intent.md) decides, unless the persona names another. Permission mode is what protects that folder: the first live test allowed a command that wrote a file into the sample project’s folder.
- **The card is Postbox’s, not a catalog block.** Your answer goes to the waiting tool call, not to the agent as a message.

## Refusals

Claude Code also refuses calls without asking anyone: auto mode’s classifier, a deny rule, the mode, or a background subagent that can’t ask. It reports each refusal as a `permission_denied` event (with `agent_id` when a subagent was refused), and lists them all in the result’s `permission_denials`. Postbox turns each into a refusal card ([#65](https://github.com/HJeon139/postbox/issues/65)). The card shows what happened; it never makes the agent need you, notifies, or waits for an acknowledgment, because the agent already has the refusal as its tool’s result and retries or works around it (intent.md, principle 8: an alarm you can’t act on is tedium, and a refused call used to pulse “needs you” until the person pressed Leave it, though there was nothing they had to decide). What it offers, if you choose:
- **Allow once and retry:** the exact call (`Bash(rm copy.txt)`) is passed with `--allowedTools`, for the next turn only. The agent is told to try it again exactly as before. A rule that matches a call settles it before auto mode’s classifier runs ([permission modes](https://code.claude.com/docs/en/permission-modes), “How the classifier evaluates actions”; narrow rules such as `Bash(npm test)` stay in effect in auto mode), so this answers most of the classifier’s refusals too. Not all: the same page lists writes to protected paths, critical-path removals and commands with per-command allowed domains as going to the classifier anyway, and `autoMode.classifyAllShell` in your own settings sends every shell command there ([auto mode config](https://code.claude.com/docs/en/auto-mode-config)). Postbox doesn’t detect those yet, so the card still offers Allow once for them.
- **A chained command gets neither** Allow once nor Always allow ([#238](https://github.com/HJeon139/postbox/issues/238)). Claude Code matches each part of `a && b`, `a | b`, `a; b` or `a &` against the rules on its own ([permissions](https://code.claude.com/docs/en/permissions), “Compound commands”), so a rule for the whole line never matches it. Postbox takes a command substitution as a part too, since the same section says deny and ask rules find a command there. A heredoc is read as the shell reads it ([`shared/command-chains.mjs`](../../shared/command-chains.mjs)): its word after quote removal ends the body, which isn’t a part, unless the word is unquoted and the body holds a command substitution, which runs, or a shell on its line runs the body. So are a comment (a quote in it opens nothing), `$''` and a process substitution `<( )`, which runs a command as `$( )` does. The card says so, and suggests asking the agent to run the parts as separate commands. A permission card from the CLI’s prompt tool offers no Always allow for one, for the same reason. The CLI’s own “don’t ask again” saves a rule per part instead; Postbox doesn’t, since rules for the parts of `echo … | base64 -d | bash` would allow every other line made of them.
- **Always allow:** a broader rule (`Bash(rm:*)`, `WebFetch(domain:example.com)`, built in [`server/permission-rules.mjs`](../../server/permission-rules.mjs)) goes into `.claude/settings.local.json` in the agent’s folder. That’s where the CLI saves “don’t ask again”, so the terminal and Postbox share it.

```mermaid
sequenceDiagram
  participant A as Agent (Claude Code)
  participant S as Stream mapper
  participant R as Runtime
  participant Y as You
  A->>S: system permission_denied (tool, reason, agent_id)
  S->>R: ctx.denied
  R->>Y: refusal card, shown (no need, no notification)
  A->>A: has the refusal as its call’s result, and retries another way or carries on
  opt you choose to allow it
    Y->>R: Allow once, or Always allow
    R->>A: next turn with the rule allowed, and a note to try again
  end
```

- **A call you declined isn’t a refusal.** The result’s list includes calls you said no to on a permission card. The prompt tool passes the call’s `tool_use_id`, the card keeps it, and the runtime skips those.
- **A deny rule still wins.** Claude Code checks deny before allow, so Always allow can’t override your own deny rules, and the card says so.

## Chained commands

**Decision** ([#238](https://github.com/HJeon139/postbox/issues/238), [#309](https://github.com/HJeon139/postbox/issues/309); [`shared/command-chains.mjs`](../../shared/command-chains.mjs)). Claude Code checks each part of a chained command against the rules on its own, splitting at `&&`, `||`, `;`, `|`, `|&`, `&` and newlines ([permissions](https://code.claude.com/docs/en/permissions), “Compound commands”), so a rule for the whole text never matches it, and Allow once or Always allow with one would do nothing (“Refusals”). Allow rules don’t split at a command substitution, `$( )` or backquotes, a separator in `${ }`, or one in `[[ ]]`, so none of those chains: real Claude Code 2.1.310 turns ran `touch "$(echo f)"`, a backquoted one, `echo ${x:-a;b}` and `[[ -d a && -d b ]]` on the exact command’s rule, and refused `cat <(echo hi)` and `echo $((1|2))` on theirs, which still chain. A separator inside a substitution still chains, since no turn showed a rule matching it. Each of these is still a part, as deny and ask rules find a command there.

**What isn’t a separator.** Quoted text, escapes, a heredoc’s body, and the `|` or `&` of a redirect (`>|`, `2>&1`, `&>`); and `$(( ))` is arithmetic, where `<<` is a shift. A backslash-newline is nothing, outside single quotes and a quoted heredoc’s body: the shell removes it before it reads the words (POSIX, “Escape Character”), so it can’t split an operator such as `<<` or `$(`, nor end a line. A comment runs to the end of its line, and a quote in it opens nothing; in `$''` a backslash escapes a quote.

**What runs.** The write guard ([#112](https://github.com/HJeon139/postbox/issues/112), [`server/write-guard.mjs`](../../server/write-guard.mjs)) and the panel’s effective view ([`shared/permission-match.mjs`](../../shared/permission-match.mjs)) check each command the shell would run, from the same scan (`splitCommand`). A process substitution, `<( )` or `>( )`, runs one as `$( )` does, and a heredoc’s body is commands when a shell is on its line (`bash <<EOF`, `cat <<EOF | bash`), which also chains the command. Where the scan can’t be sure, it reads the text as commands too, so whatever might run there is still checked: after a quote that never ends, which the shell refuses; a body with no delimiter line, since its `<<` may have been a shift; and, nested past `MAX_DEPTH` or past its work budget, every piece between operators.

**Revisit when** a Claude Code release changes how its rules split a command: run #309’s turns again.

## Answers on a permission card

From [#66](https://github.com/HJeon139/postbox/issues/66) and [#10](https://github.com/HJeon139/postbox/issues/10). The waiting call gets one of four answers:
- **Allow:** `{ behavior: "allow", updatedInput }`, as asked.
- **Always allow:** allow, and keep allowing calls like it. The card says the rule and where it’s saved before you click.
  - The CLI’s prompt tool gets no suggestions and no agent id: a real turn recorded only `tool_name`, `input` and `tool_use_id`, for the agent’s call and for a subagent’s ([`permission-prompts.json`](../../tests/fixtures/claude-code/permission-prompts.json)). So Postbox makes the rule as it does for a refusal ([`server/permission-rules.mjs`](../../server/permission-rules.mjs)) and saves it in `.claude/settings.local.json` itself. Any suggestions a prompt carries are ignored, since a copy of the CLI’s prompt could carry any (“A prompt counts only for a call its stream showed”, above). A rule too long to keep (a command with a heredoc only ever gets its exact text) isn’t offered.
  - **On a host** ([#120](https://github.com/HJeon139/postbox/issues/120)), where with harness first a card comes only when the host’s Claude Code itself asks, Always allow offers the same rule, but Postbox saves it in its own store, for that persona on that host, and sends it in each later host turn’s `--settings` as an allow rule ([`server/host-rules.mjs`](../../server/host-rules.mjs)): nothing is written on the host or in the folder here, a local turn and another host never get it, and the permissions panel lists it with its host and removes it. A refusal card on a host still offers Allow once only.
- **Edit:** allow with the input you changed, as `updatedInput`: the command for Bash, with the call’s other fields kept, else the input’s JSON, which has to parse. An input too large to keep on the card (16,000 characters) can’t be edited, only allowed as it is. The recorded turn ran the edited command.
- **Don’t allow:** `{ behavior: "deny", message }`, with your reason in the message, when you give one.

A subagent’s prompt names the subagent. The CLI passes only the call’s id, but the subagent’s `tool_use` streams before its prompt arrives, so the stream mapper already knows who made the call.

## The permissions panel

The panel shows one agent in one conversation: its mode, its rules, its folders and its MCP servers. It’s reached from the room’s form in the main menu (the gear after the conversation’s title) and the persona editor.
- **Rules** come from where Claude Code reads them, each with its source: the person’s user settings (only when the persona loads their setup), the project’s shared `.claude/settings.json` (shown, never written), the folder’s `.claude/settings.local.json`, this conversation, and the persona’s Tools (#5) as deny rules. So a rule made in the panel shows in the CLI’s `/permissions`, and the reverse.
- **Saving:** in the folder’s local settings by default, as the CLI saves “don’t ask again”; or for this conversation only, kept on the session and passed with every turn (allow as `--allowedTools`, deny as `--disallowedTools`, ask in the `--settings` overlay’s `permissions.ask`); or in the person’s user settings. Changes to one file run one at a time, and each is written atomically, beside the real file: a settings file that’s a link stays a link. One that isn’t valid JSON is named and left alone. User settings follow `CLAUDE_CONFIG_DIR`, as Claude Code’s do.
- **Folders** added for a conversation go to `--add-dir` from the next turn.
- **The mode** is the persona’s, so it reaches running conversations from their next turn, as [intent.md](../intent.md) says.
- **Which rule decides** a typed call is answered in Claude Code’s order: deny, then ask, then allow, then the mode, with the rule forms Claude Code documents ([`shared/permission-match.mjs`](../../shared/permission-match.mjs); [Claude Code’s permission rule syntax](https://code.claude.com/docs/en/iam)). The panel says Claude Code has the final say: hooks, managed settings and its own checks (paths outside the working folders, auto mode’s safety check) aren’t modeled. The forms it reads:
  - a tool on its own (`Bash`, `WebFetch`), or with `(*)`, matches every use of it;
  - Bash: `Bash(npm run build)` exactly; `Bash(npm test:*)` the command and anything after it; `Bash(git * main)` a glob, where `*` is any text and `ls *` (a space before the star) needs a word break, so it doesn’t match `lsof`. A command that chains is split as the shell reads it (“Chained commands”, below): a deny or ask rule that matches any part decides, and an allow rule has to cover every part;
  - WebFetch: `WebFetch(domain:example.com)` the host, `domain:*.example.com` its subdomains too;
  - Read and Edit: gitignore-style paths. `//abs` is absolute, `~/x` is under the home folder, `/x` is under the settings file’s folder (the agent’s folder; the home folder for user settings), and `x` or `./x` under the folder it works in. `*` stays in one folder, `**` crosses folders, and a pattern without a slash matches a name at any depth. Edit rules cover every tool that changes files, Read rules every tool that reads them;
  - MCP: `mcp__server` (or `mcp__server__*`) every tool of the server, `mcp__server__tool` one tool;
  - anything else, such as `Agent(Explore)`: the tool, and its specifier exactly.

**Revisit when** the CLI’s stream carries a call’s suggestions (then the CLI’s cards can use them too; a prompt’s own can’t be trusted), or Antigravity’s hook can name the call its stream shows.
