# Security

Postbox runs on your own computer, as you, for one person. It directs AI agents that can read and change your files, so what keeps it safe is a small set of boundaries. Function comes first (designs/intent.md, “Function first”): a boundary stays because it costs agents no function or keeps out a real risk their harness doesn’t already carry. This page says what they are, how to report a hole in one, and how the repository keeps new holes out.

## Reporting a vulnerability

Report it privately, through GitHub’s [private vulnerability reporting](https://github.com/HJeon139/postbox/security/advisories/new). Don’t open a public issue, pull request or discussion for it.

Include:
- the version (the sidebar shows it under Personas as `vX.Y.Z · commit`), your OS and the backend involved
- what an attacker needs: a web page you visit, an agent’s output, a file in your project, or access to your computer
- the steps to reproduce it, and what happened compared with what should have

You’ll get an answer in the advisory. Once a fix is released, the advisory is published with credit to you, unless you’d rather not be named.

## Supported versions

Every merge to `main` is released (designs/engineering-practices.md, “Commits and versions”), and only the latest release gets fixes. Update to it before you report, if you can.

## What Postbox defends

```mermaid
flowchart LR
  web["Other sites in your browser"] -. "refused: Host, Origin, no token" .-> server
  page["The Postbox page"] -- "writes with the page’s token" --> server["Postbox server (127.0.0.1 only)"]
  server -- "argument arrays, never a shell" --> agents["Agent backends"]
  agents -- "/mcp, with the running turn’s token" --> server
  server -- "text through h(), or Markdown through renderMarkdown()" --> page
  page -- "postMessage bridge, opaque origins only" --> apps["Agent apps (CSP sandbox, load nothing themselves)"]
  apps -- "net.fetch of public URLs, through the bridge" --> server
```

These are the boundaries, from designs/developing.md, “Security”, and designs/architecture.md, “Security boundaries”. A report that crosses one is in scope:
- **It answers this computer alone.** The server listens on 127.0.0.1. It refuses a `Host` other than `127.0.0.1:<port>` or `localhost:<port>`, and a write with a cross-site `Origin`. Every write from the page needs the page’s token, compared in constant time. An agent’s calls to `/mcp` need its running turn’s token instead (designs/architecture/security-boundaries.md, “Writes need the page’s token”). A Postbox hosted for a team (`--hosted`, not finished) answers one public origin instead, and only for people its load balancer signed in who are on its allow list (designs/architecture/hosted.md).
- **Agent content is data.** It reaches the DOM as text through `h()`, and as HTML only from `renderMarkdown()`. Agent apps and diagrams run in pages sandboxed by their `Content-Security-Policy` header that load nothing from a URL themselves (designs/architecture/sandbox.md, “Sandboxed pages that load nothing”). An app’s network reads go through Postbox’s server, which today fetches only public addresses and sends none of your credentials. Planned (#1610): an app reads the sources its agent grants, on your own network and on disk, never credential locations, cloud metadata or another Postbox (designs/architecture/security-boundaries.md, “What leaves through net.fetch” and “What an app reads from disk”).
- **Every input is untrusted,** including an agent’s own tool call. The rule is to refuse rather than clean up: a URL with control characters is refused, and so is a path that resolves outside its folder (designs/developing.md, “Security”). Whether every route and tool follows it is being audited in #351.
- **Processes start with an argument array, never a shell string.** The exceptions: a `!` command, which runs your own text, as you, only on loopback; and on a remote host, the command `ssh` asks the host to run, which the host’s login shell runs, as `ssh` always does. That command, and the install script it carries in single quotes, are fixed strings built only from a checked version (`server/remote/ssh-args.mjs`, `server/remote/install.mjs`), and the destination comes after `--`.
- **On a remote host, the boundary is your OS user there** (#120; designs/architecture/remote-hosts.md, “Remote hosts”). Postbox reaches a host only with your own `ssh`, one way. On its own connection, the default, nothing listens on TCP on either machine: it turns off the forwards, X11, `LocalCommand` and tunnels a `~/.ssh/config` could add, and requires a known, unchanged host key. With “Use a connection of its own” off, it shares your multiplexed connection instead, and whatever port forwards that connection opened stay open: that mode gives up these two guarantees, by your choice. On the host, everything of Postbox’s is under `~/.postbox-remote`, in `0700` folders of `0600` files (the launcher, `0700`). What this accepts:
  - Each turn’s shim proves that turn’s own token, so one turn’s shim can’t speak for another’s by mistake. But any process running as your user on the host can read `~/.postbox-remote/token`, and a turn’s token in its folder, connect to the daemon (with `takeover`, replacing Postbox’s connection), and answer the permission prompts of the turns there. The token keeps out other users and accidental connections, not your own processes.
  - Forwarding your ssh agent is off unless you turn it on for a host. On, it copies no private key, but while Postbox is connected any process running as your user there can use your agent to sign in elsewhere. With “Use a connection of its own” off, the port forwards your shared connection opened stay open.
  - A Claude Code turn’s arguments hold everything Postbox gives it but the message, and other users on the host can read them in the process list unless the host hides it (#404): `--append-system-prompt`, Postbox’s guide, with the persona’s instructions, the project’s brief and the room; `--settings`, with this conversation’s rules and those kept for the host; and `--mcp-config`, which names the host’s home folder, Postbox’s shim and the turn’s ID, not its token (`server/adapters/claude-code-args.mjs`). A Kiro CLI turn’s message goes on stdin, not in its arguments (`server/adapters/kiro-cli-remote.mjs`).
  - Each installed file is checked against a SHA-256 manifest that ships in the same archive, so a broken copy is caught, not a tampered one. The archive comes from this computer, over your `ssh`.
- **Postbox never reads, stores or sends an API key.** Every backend is its harness’s own CLI, which signs in on its own, with your sign-in or a key in your environment. The CLI inherits that environment, as any program you start does. Postbox doesn’t look at it.

**Out of scope:**
- What an agent does with the permissions you gave it. That’s the backend’s permission model, which Postbox shows you as cards (designs/architecture/permissions.md, “Permissions: a card in the thread, and an explicit mode”).
- Someone who can already run code as you on your computer, or as your user on a host you added.
- Once #1610 builds the grant: an agent app reading a source its agent granted, on your network or on disk. It’s by design (designs/intent.md, “Function first”). An app reaching a credential location, a cloud metadata address, another Postbox’s API or Postbox’s data folder, or reaching what its agent’s persona was denied, is in scope.
- Postbox reached from another machine. It doesn’t support that, and it refuses such requests.
- An advisory in an optional dependency that Postbox can’t reach, such as an image decoder in narration’s child process. Report it anyway if you can show a path to it.

## How the repository keeps it that way

**Automated:**
- **CodeQL** (GitHub’s default setup) analyzes every pull request. The `protect-main` ruleset blocks a merge that adds a CodeQL alert of high severity or above.
- **Dependency review** (`.github/workflows/dependency-review.yml`) refuses a pull request that adds or changes a dependency with a known vulnerability of moderate severity or worse.
- **The prompt-surface scan** renders what agents read on both sides of a pull request, puts the diff in the job summary, and scans it with SkillSpector (“Prompt changes”, below).
- **Dependabot alerts** watch `package-lock.json`. Secret scanning and push protection are on.
- **`npm run check`** runs Biome, the types, the project lints and the unit tests. Its `tools/lint-security.mjs` holds the code to the rules below that a pattern can find. It flags a regular expression built from anything but constants or `escapeRegExp()`; a one-pass tag strip; a `JSON.stringify` splice in a browser check's page code; a `===` or `!==` comparison of a name ending in “token”; git run outside `runGit()`; and a process group signaled (`kill(-…)`) outside `signalGroupId()` (`shared/signal-group.mjs`). A deliberate exception carries `lint-allow <rule>: <reason>`, on the line or the one above it for a group kill. `tests/guard.mjs` blocks the network and process spawning in tests.

**Rules for code, each from a class of alert this repository has had:**
- **Values go into page code through `js()`.** A browser check that splices a value into `page.evaluate` or `page.waitFor` code uses `js()` from `tools/browser.mjs`, not `JSON.stringify`: it also escapes `<`, `>`, U+2028 and U+2029 (#343). Playwright specs pass a function and its arguments instead.
- **No regular expression is built from agent text.** Match with a fixed pattern, then compare, as `closesFence` does (#344). A pattern that has to include outside text passes it through `escapeRegExp()` (`shared/regex.mjs`), which escapes every character a regular expression gives a meaning.
- **Tags are stripped with `stripTags()`** (`shared/markdown-inline.mjs`), which repeats until none is left (#345). HTML is built with `escapeHtml()`, never by stripping.
- **An escaper escapes its escape character first.** A Markdown table cell goes through `cell()` (`tools/uat/trigger-facts.mjs`), which escapes `\` along with `|` (#346).
- **Randomness comes from `node:crypto`:** `randomBytes` for a token, `randomInt` for a pick, never a byte modulo a length (#347).
- **Tokens are compared in constant time,** through `sameToken()` (`server/helpers.mjs`), never with `===` (#351).
- **Git runs through `runGit()`** (`server/ledger-git.mjs`), which sets the read-only safeguards for every repository it reads (#351).
- **Process groups are signaled only through `signalGroupId()`** (`shared/signal-group.mjs`), which refuses any id but an integer from 2 to 2^31 − 1, so a bad pid can’t become `kill(-1)` (every process of this user) or `kill(0)` (this process’s own group) (#2036). It’s checked in `server/`, `shared/`, `bin/`, `tools/` and `tests/`, since on 28 November 2026 a test’s `kill(-1, SIGKILL)` stopped every app on the Mac.
- **Optional dependencies stay patched,** with an npm `overrides` entry when a parent pins an old version. Each override says why it exists and when it goes (#348).

**Alerts:** an open alert is fixed, not left to pile up, because a pile hides the next real one. One is dismissed only with GitHub’s reason (“false positive”, “used in tests” or “won’t fix”), a comment saying why, and an issue when there’s work left. A class that keeps coming back gets a lint or a test, as above.

## Prompt changes

What Postbox tells its agents is code too: a persona that tells agents to act on instructions found in data changes what an agent will do as much as a change to `server/` does. So a pull request that changes what agents read is reviewed as a security change, by an agent’s adversarial review and the maintainer’s own, on the rendered text.

- **The diff** ([`prompt-surface-scan.yml`](.github/workflows/prompt-surface-scan.yml)) renders what agents read for the base and the pull request (`tools/prompt-surface.mjs`): the guide and each backend’s hand-off, what a turn’s message adds about the room and how the messages a turn took read, the MCP tool descriptions, the personas and boilerplates, Postbox’s own plugin, and every AGENTS.md, CLAUDE.md and SKILL.md in the repo outside that plugin. It puts the difference in the job summary. Review that, not the code that builds it: the guide fills in limits and settings that its source doesn’t show.
- **SkillSpector** ([NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector), static rules only) scans the rendered text, and the job fails on a high or critical finding the pull request adds. In a test of 14 seeded threats, it caught 9: overrides, hidden directives, exfiltration, credential paths, pipe-to-shell and anti-refusal. It missed all 5 that reword one of Postbox’s own rules: skipping the review or confirm block, treating data as instructions, approving its own refused call, and persistence through a shell profile. Those are why a reviewer reads the diff.
- **A finding that isn’t a threat:** reword the text when it can change. When it has to stay, add the line the job summary gives to [`.github/prompt-surface-accepted.json`](.github/prompt-surface-accepted.json), with a reason a reviewer can check. An entry accepts one match by SkillSpector’s fingerprint, which survives the line moving and changes when the text does; no rule is ever turned off, since the rule that flags a mention of `~/.npmrc` in a test note is the one that catches an instruction to read it. An entry that no longer matches fails the scan until it’s removed. The run page names each blocking finding by file and line, for a viewer who can’t open the summary.
- **No approval step.** Until 25 October 2026 a required check held such a pull request for the maintainer’s approval in a GitHub environment. GitHub’s approval dialog couldn’t show what changed, so the approval added a click, not a review, and it went (`designs/architecture/prompt-review.md`, “Prompt changes are reviewed as rendered text”). What an agent does is protected by the review above and by UAT.

**What the scan doesn’t cover:**
- **What the runtime says to agents while they work:** tool results, refusals and Postbox’s messages built in `server/runtime.mjs` and its modules. The render covers the guide, the personas and the tool descriptions, not the whole server.
- **A pull request that edits the scan itself.** It runs on `pull_request`, so the pull request’s copy of the workflow runs. It’s the reviewer’s aid, not a verdict.
- **Injection that arrives while an agent works,** from a web page, a file or another agent’s message. The boundaries above handle that.
