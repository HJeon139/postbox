# A running room moves to a new build

Part of [the architecture](../architecture.md).

**Status:** experimental, 31 December 2026 ([#2898](https://github.com/HJeon139/postbox/issues/2898)). `postbox --finish` and the two wakes below are built. The button beside the version is proposed, and has a section of its own. Two rooms of real Claude Code agents, with an agent on a host among them, were updated with an earlier version of it on 1 January 2027 and lost nothing. In a [later live check that day](https://github.com/HJeon139/postbox/pull/2902), a Codex background job was under way during the update. Each affected agent was told once per restart that its command had stopped. Nothing was lost.

## Why

Each merge to `main` is a release, and a room at work can’t take one without cutting its agents off. The person, or the agent that runs the room for them, had to wait until everyone was idle, which a busy room may not be for hours. Until then a fix that has merged doesn’t reach it.

## Decision

**Postbox finishes before it stops.** `postbox --finish` asks the Postbox running on a data folder to let the turns under way end and to start no others. It then closes as Ctrl-C closes it. What comes meanwhile waits in each agent’s inbox, which every start already drains, so the new build needs to know nothing of it.

```mermaid
sequenceDiagram
  participant U as postbox --finish
  participant O as The old build
  participant A as Agents
  participant N as The new build
  U->>O: SIGUSR2
  O->>O: No agent starts a turn from its inbox
  Note over A: Turns under way end by themselves
  A-->>O: Their replies, and messages to each other, which wait
  alt They end within the limit
    O->>O: Closes
  else 30 minutes pass
    U->>O: SIGTERM: turns are cut, and given again
  end
  U-->>N: The command exits, and the new build is started
  N->>A: The inboxes drain
```

- **What it waits for** (`underWay`, `server/finish-turns.mjs`): a turn on this computer, a subagent that works on in the background, and a report a live Claude Code process still owes of work that ended. A message that comes meanwhile doesn’t move a subagent to the background to free its agent, since it waits for the next start anyway.
- **What it doesn’t wait for:**
  - A turn on a host. It runs on there, and is attached again ([remote-hosts.md](remote-hosts.md)).
  - A turn that waits only on the person’s card, which could be for hours. Its request expires, and its agent is told to ask again.
  - A background job. A development server never ends, so it would hold every update to the limit. It’s stopped, and its agent is woken after the start to start it again ([background-processes.md](background-processes.md), “Shutdown and restart”).
- **Send now and Retry.** Send now on a message that waits for an idle agent starts its turn at once, and the finish waits for it. With a turn under way, Send now stops that turn, and its message may wait for the next start. A Retry of a turn that a message started waits for the next start, and one with no message in the inbox starts at once and is waited for. Nothing is lost either way.
- **The limit is the command’s** (`--within`, 30 minutes), so it needs no setting. Ctrl-C and SIGTERM stop Postbox at once, as before, and cut a finish short. Ctrl-C on the command ends only the command: Postbox still finishes and stops, and the command says so, and that `--within 0` stops it now.
- **A signal, not a route.** Only the account Postbox runs as can send one, so it adds nothing to what a page or another person can ask. SIGUSR2 ends a process that doesn’t listen for it, so a Postbox that does writes `postbox.finish` in its data folder, with its process ID and when that process started. The command signals only the process that file and `postbox.lock` both name. It leaves an older build, or another program that has the process ID now, alone.
- **Who else might send SIGUSR2.** None of Postbox’s own code does, and its server runs under plain `node`, with no process manager. [nodemon](https://github.com/remy/nodemon#controlling-shutdown-of-your-script) sends it by default to mean “restart”. Someone who runs Postbox under it gets a gentler stop than before: the turns under way end first, where SIGUSR2 used to kill the process at once and leave its agents’ processes behind. A tool that gives up waiting and kills Postbox does what it did before. Node keeps SIGUSR1 for its debugger, and SIGHUP means a closed terminal, which must not hold Postbox open.

## What a stop does to work under way

| Work | Ctrl-C | `postbox --finish` |
|---|---|---|
| A turn on this computer | Cut, and its message given again: the agent finds out how far it got | Ends by itself |
| A queued message | Kept | Kept |
| A background subagent | Stopped. Its agent is woken once, and told | Ends by itself, and reports |
| A background job | Stopped. Its agent is woken once, and told | The same |
| A turn Claude Code opened to report ended work | Cut. Its agent is woken once, and told (lost before #2898) | Ends by itself |
| A job an earlier turn started, in a later turn | Stopped. Its agent is woken once, and told (on Codex, without a word before #2898) | The same |
| A temporary agent | Its turn is cut, and its task given again | Its turn ends by itself, and its result waits for its parent |
| A scheduled wake | Kept. One under way runs again, with a note | Kept |
| A permission card | Expires, and its agent is told to ask again | The same |
| A turn on a host | Runs on, and is attached again | The same |
| An open page | Connects again, and loads itself for the new build ([page-version.md](page-version.md)) | The same |

## What the person sees while it finishes

A message sent then shows in the room at once, and its agent’s queue button counts it. For an agent with no turn under way (idle, waiting on a job, or failed) that has a message waiting, the row explains that Postbox is updating and messages arrive after it restarts. Screen readers announce the same reason when Postbox queues the message ([#2917](https://github.com/HJeon139/postbox/issues/2917)). The terminal names the agents still at work. The page then connects to the new build, loads itself once the person is still, and brings back the words they hadn’t sent (`tests/browser/finish-update.spec.mjs`).

## The button beside the version

**Status:** proposed, 2 January 2027 ([#2964](https://github.com/HJeon139/postbox/issues/2964)). Built: the check of a release (`server/update/signed-statement.mjs`), the starter with going back (`server/update/starter.mjs`), looking for, getting and unpacking a release (`server/update/updates.mjs`), and the button (`app/js/update-button.mjs`). Nobody sees the button yet, because nothing is signed: the owner’s answer on signing in the public log is “Not yet”, so no release can be found. The integrator reviews each part as a security change, since it installs and runs code from the network.

**Decision.** When GitHub has a newer release, a button with an arrow and “v5.93.0” comes beside the version. A click opens a card over the sidebar’s foot, which says who the update touches. Once the person presses Upgrade, Postbox moves there on the same data folder, port and flags. Nothing updates without that, and there is no setting for it.

```mermaid
sequenceDiagram
  actor P as The person
  participant O as The old build
  participant S as The starter
  participant G as GitHub
  participant N as The new build
  O->>G: The newest release’s signed statement
  O->>O: Checks it
  O-->>P: An arrow and “v5.93.0”
  P->>P: Clicks, and reads who it touches
  P->>O: Upgrade to v5.93.0
  O->>G: The package
  O->>O: Checks it against the statement, then unpacks it
  O->>O: Finishes as postbox --finish does (the person can cancel)
  O->>S: Start this folder, then closes and exits
  S->>S: Copies the store’s files, and syncs the copy
  S->>N: Starts it
  alt It has loaded everything
    N->>S: Ready
    S->>S: Records the new build, then renames the copy away and syncs
    S->>N: Go: it listens, and agents start
  else It exits, or says nothing for 5 minutes
    S->>S: Ends it, and puts the copy back
    S->>O: Starts the old build again, which says what happened
  end
```

### What a release carries

A job after today’s release job checks out the release commit, runs `npm pack`, and has GitHub sign a statement of what it built ([artifact attestations](https://docs.github.com/en/actions/concepts/security/artifact-attestations)). It publishes a GitHub release with two files: the package, `postbox-<version>-format<DATA_FORMAT>.tgz`, and the statement with its signature, always named `postbox.sigstore.json`.

- **It builds a commit, not a tag.** The first job hands over the SHA of the release commit it pushed, and the second checks out that SHA, so nothing that happens between them changes what is signed. It runs only when the first job released something: with no SHA, it is skipped.
- **The signing job never holds the deploy key.** It is a job of its own, with `contents: write`, `id-token: write` and `attestations: write`. Today’s job keeps its read-only token.
- **It runs Postbox’s own check on the two files before it publishes them,** with the previous release’s code too, once there is one. A release that running copies couldn’t check fails there, loudly, and no button appears for it.
- **It runs after the tag is pushed,** so if it fails, today’s release is untouched.

### What proves a download is ours

GitHub signs with a key that exists for minutes, and the certificate for that key names the repository, the workflow file and the branch of the run that asked. No secret of ours can be stolen to forge one. Postbox checks, in this order, with only `node:crypto` and a short reader for the certificate’s fields:

1. The certificate was issued by [Sigstore’s](https://docs.sigstore.dev/about/security/) authority, whose certificate is in Postbox’s code.
2. Sigstore’s public log signed an entry for this statement, this signature and this certificate, at a time when the certificate was valid. The log’s key is in the code too.
3. The certificate’s key signed the statement, and it is a build statement: its payload type is `application/vnd.in-toto+json`, its type `https://in-toto.io/Statement/v1`, and its predicate type `https://slsa.dev/provenance/v1`. Another kind of statement signed by the same workflow is refused.
4. The certificate names `.github/workflows/release.yml` of `HJeon139/postbox` at `refs/heads/main`, run on GitHub’s own machine, and the repository’s number, 1428077427, which a new repository under the same name wouldn’t have ([the fields](https://github.com/sigstore/fulcio/blob/main/docs/oid-info.md)).
5. The statement names one file, `postbox-<version>-format<n>.tgz`, and its SHA-256. So the version and the data format are signed: an old release put up again under a new name still says its own version.
6. After the confirm, the downloaded file has that SHA-256, and the code in it that version. The format isn’t compared: a release years newer may keep it in another place.

**It works in plain Node.** A 37-line trial on 2 January 2027 (Node 24.22.1) accepted the three build attestations of the GitHub CLI’s v2.108.0, in about 1 ms each, and matched the downloaded file’s digest. It refused all seven altered cases: a changed statement, a moved time, another log entry, certificate or signature, and the wrong repository or workflow. It used no dependency, token or `gh`.

| What happens | Does the check stop it? |
|---|---|
| A release file is replaced, on GitHub or on the way | Yes |
| A stolen token that can publish releases, but not push to `main` | Yes |
| A tag is moved | Yes. Postbox never asks for a tag’s code, and the package was signed as it was built |
| A changed workflow on a branch, in a pull request or in a fork | Yes: the certificate names its branch or repository |
| An older release offered as new | Yes: it isn’t newer, by its signed version |
| Someone hides a release | No, and then nothing shows |
| A harmful change merged to `main`, the release workflow included | **No** |
| A stolen maintainer login, or the deploy key, which can push to `main` | **No** |
| A harmful version of an action the signing job uses | **No.** Each is pinned to a commit |
| GitHub or Sigstore itself is broken into | **No** |

**What it leaves out** of what `gh attestation verify` does: it doesn’t check that the certificate is in Sigstore’s certificate log, or the log entry’s place in its tree. Both would catch Sigstore’s own authority or log misbehaving, and would take a good deal more code. Sigstore’s [bundle format](https://github.com/sigstore/protobuf-specs/blob/main/protos/sigstore_bundle.proto) expects the second one, so leaving it out is our choice and not the format’s. It also trusts the authority’s intermediate certificate directly, with no chain up to Sigstore’s root, and doesn’t check that the run’s certificate is marked for signing code: only that authority can issue under it, and the fields above say which run it’s for.

**When Sigstore changes its keys.** The authority’s certificate runs to October 2031. Sigstore has a [newer log](https://blog.sigstore.dev/rekor-v2-ga/) in another format, and the release workflow’s pinned action decides which one is used. So Postbox learns a new key or format in one release, and the workflow moves to it in a later one. Someone further behind than that sees “Check failed” beside the version (“Looking for a release”), and [updates by hand](../running.md#updating-by-hand) once.

**Turned down: a key of our own** in the release environment, which Postbox would check in ten lines. Anyone who can run code in that job once could copy it and sign anything, forever, with no public record. It is the one to take if Sigstore’s formats prove to be trouble.

### A merge reaches everyone who clicks

Agents in a room can merge here. A merge is released once `main`’s checks pass on it, and everyone who then clicks runs it, as the person, outside any sandbox. That is so today for anyone who pulls `main`. The button makes it one click.

**There is no delay, and no step by hand in between.** The person’s click is the gate. A merge to `main` needs three passing checks, a code scan and an approval. The approval is weaker than it sounds: a repository admin can merge without one, and so can an agent that uses an admin’s sign-in. To take a bad release back, the maintainer marks it as a pre-release on GitHub. The one before it is the newest again, and the button goes at the next look. Someone who has the card open by then can still install it, unless its files are deleted too.

### Looking for a release

- **Where the address comes from:** a constant in the code. No setting, flag, environment variable, message or tool reads or changes it, and none turns the check off. Tests pass theirs as an argument.
- **What it asks:** `https://github.com/HJeon139/postbox/releases/latest/download/postbox.sigstore.json`, and after the confirm the package at `…/releases/download/v<version>/`. It follows at most three redirects, only over HTTPS, and only to `github.com` and `release-assets.githubusercontent.com`, where those lead today. It doesn’t use GitHub’s API, which limits calls without a token and on 2 January 2027 returned only a link to a compressed copy of the signature.
- **What it sends:** a plain GET with the name `postbox`. No version, no identifier and no cookie. GitHub sees the computer’s address, as it does for `git fetch`.
- **How often:** a minute after the start, then once an hour. A click asks nothing more than the package itself. Offline, refused, too slow (10 seconds) or no such file shows nothing and logs nothing.
- **The button shows only once the statement has passed the check,** so it never names a version nobody signed. A version no newer than the running one shows nothing.
- **A statement that fails the check is said, quietly.** Otherwise someone stays on an old build without knowing. In the button’s place it says “Check failed”. That opens a dialog: GitHub has a release that Postbox couldn’t verify as this repository’s own, so it isn’t offered. Either it is signed in a way this version doesn’t know yet, or it isn’t genuine. It links to the steps for updating by hand, which start with checking the release. A statement that itself says it is no newer shows nothing.
- **Who doesn’t look:** a hosted Postbox, whose deployer picks its version; the demo; and a Postbox started as `node server/index.mjs`, as tests and test rooms do.

### Who can press it

**Only the page’s token stops an agent from calling the same route,** as with every write. The token stops the ordinary way in: a plain `curl` gets no token, so it gets 403. No tool starts an update, and an app’s frame can’t send the request. But an agent with a shell on this computer runs as the person. One that sets out to can forge a browser’s headers, get the token and press the button ([security-boundaries.md](security-boundaries.md), “What it doesn’t”). The confirm is on the page, so it doesn’t stop that either.

**What that agent would gain is small.** It could move Postbox to this repository’s newest release, and to nothing else: the request carries a version, never an address or a file, and the check still runs. With the same shell it can already stop Postbox, or change the files Postbox runs from. Like a `!` command, the route also refuses a request from another computer.

### The click

- **It asks first,** in a card that rises over the sidebar’s foot, by the version it’s about. The owner chose it over a dialog on 1 January 2027. It’s titled “Upgrade to v5.93.0?”, and answers what a person managing a room wants to know, who it would interrupt:
  - a clock, “Finish first · 30 min max”, and the agents whose turns end first, each by its ring and name. Past three, the rest are counted. No new turns start meanwhile. After 30 minutes, the turns left are stopped and given again, as with the command;
  - a red square, “Job stops”, and each background job or `!` command on this computer, with whose it is. Their agents are told after the restart. A job on a host runs on, so it isn’t there. With none, the line isn’t either;
  - a link to the changelog of that version on GitHub;
  - “Upgrade” and “Cancel”.
- **A dialog asks instead when more is at stake,** since it needs the room: for a new major version, and when the signed format is higher than this build’s. Then it says: “Once v6.0.0 runs, v5.93.0 can’t open your conversations again.”
- **Why the format is signed, and not read from the version:** a raise is meant to be a major version, but formats 2 to 5 came in v5.15.9, v5.30.0, v5.40.0 and v5.42.0.
- **Who it touches follows the room** while the card is open. The server says who (`GET /api/update`), by the same count that the finish waits for.
- **It installs the version it showed.** The page sends that version, and Postbox downloads the file whose signed digest it holds for it. It keeps the digest of each release it has offered since it started, so a newer one that comes while the card is open changes nothing: the person gets what they agreed to, and the button offers the newer one afterward. A version it never offered is refused. If the file can no longer be downloaded, the update fails as any download does.
- **While it finishes,** the card shows the version with a climbing arrow, the agents left, and an ✕, “Cancel update”. An agent whose message waits says that Postbox is updating, as it does today (“What the person sees while it finishes”). Cancel opens the inboxes again, and everything that waited is delivered. Once Postbox is closing, it can’t be canceled, and the version’s place says “Restarting”.

### Its place

- **The line keeps its height whether the button is there or not,** 26 px. So nothing moves when the button comes, changes or goes. If a longer version leaves no room, the commit is cut short, not the button. The line stays in view while the list scrolls.
- **It takes no focus when it comes.** It is an ordinary button, reached with Tab, and a screen reader reads “v5.93.0: upgrade Postbox”. It stays the same element while the sidebar redraws, so a person on it isn’t thrown off. Enter opens the card, Tab goes into it and Escape closes it.
- **The card covers the list and moves none of it.** Its amber border and raised background say that it’s over the sidebar. Only a click opens it: in another tab, an update under way shows as the button alone, and a question open there closes, so nothing new comes under the pointer.
- **One place for everything.** “Update failed” and “Check failed” show in that same spot, and each opens a dialog with what happened. There is no card or “needs you” in a conversation. A toast comes only when a press is refused.
- **Each motion says what it is:** the button fades in and its arrow nudges up twice, once for each version; the card rises from the foot; the arrow climbs while agents finish; the circling arrow turns during the restart; the new version rolls in, in amber. With reduced motion, all of it holds still.
- **It shows where the version shows:** in the sidebar beside an open conversation. On a phone’s width there is no sidebar, so there is neither.

### Unpacking

Every limit holds while reading, not after:

| What | Limit | Today |
|---|---|---|
| The statement | 256 KB, and the download stops there | 14 KB for the GitHub CLI’s |
| The package | 50 MB, and the download stops there | 3.9 MB |
| The package, decompressed | 200 MB, and decompressing stops there | 11.7 MB |
| Files in it | 10,000 | 1,303 |

A 1.5 MB file that would unpack to 1.5 GB was stopped at that limit, at 249 MB of memory in all.

The package is checked before anything reads inside it. Then Postbox unpacks it itself. It takes only plain files under `package/`, which is all `npm pack` writes. It refuses the whole package over:
- a link, or any other kind of entry;
- an absolute path, `.` or `..`, or a character outside `A–Z a–z 0–9 . _ - /`, which every path keeps to today;
- a path that comes twice, also when only upper and lower case differ, or a file where another path needs a folder.

npm isn’t run, so no package script is. If the release needs a newer Node than this one, it says so before any agent is held.

It goes into a new folder in `~/.postbox-builds/`, one for each time, since another Postbox may run the same release. That folder is always the same one, whatever `POSTBOX_HOME` says. Builds no Postbox has used for a week are deleted at the next update, but never the one that runs, nor one an installed copy moved to. A build that runs marks its folder as used at each look for a release.

**Who can write to `~/.postbox-builds/`.** It decides which code runs at the next start, so it is as sensitive as the installed copy, and no better protected: any process running as the person can write to it. Its mode is 0700, and nothing in a build can be written to by another account, whatever the umask. At each start and each update, Postbox refuses it if it’s a link, if another account owns it, or if others can write to it. It then runs the installed copy, and says why in the terminal. Agents are kept out only as far as their own harness does it:

| Backend | What keeps an agent from writing there |
|---|---|
| Codex | Its sandbox, in every mode but Run everything: Postbox gives it the agent’s folder to write in, or nothing in Ask me (`server/adapters/codex-start.mjs`) |
| Antigravity | In Auto, agy’s own sandbox and its review of a command that would leave it. In Run everything, nothing |
| Claude Code | Postbox sets no sandbox. Its permission mode judges each call, and the person’s own sandbox settings hold if they have any. In Run everything, nothing |
| Kiro | Postbox sets no sandbox. In Auto with the Shell tool, nothing: Postbox lets it write anywhere, and nothing judges the call (`server/adapters/kiro-cli-agent.mjs`). In Accept edits, its edits are allowed only in the agent’s folders |

The same is true of the installed copy today, so this adds a place to change what runs, not a new power. Postbox adds no rule of its own for it: the harness decides.

### How it’s installed

**The installed copy is never changed, whatever kind it is.** The new build runs from its own folder, so this needs no npm, no administrator rights and no write to a clone.

| Installed as | What happens |
|---|---|
| A global package, or a project’s | The button shows |
| A clone with no changed files, on `main` with no commits of its own, or at a release’s tag, and cloned from this repository | The button shows. The clone’s files stay as they are. It’s looked at again at the click |
| Any other clone: changed files, another branch, its own commits, a fork | No button, and no look for a release |

- **Git in a clone runs nothing the clone names.** Agents work in clones, and a clone’s config can name a program for `git status` to start: `core.fsmonitor`, and a `clean` filter too. Each was seen to run. So every read goes through `runGit` (`server/remote/host/git-run.mjs`), which turns off both, and hooks, and takes no lock. With those switches neither ran, and the clone’s index stayed the same. Here git may also use no transport at all: a clone’s config can name a program to fetch what the clone lacks.
- **The next start.** `~/.postbox-builds/` records which build each installed copy moved to, from which version and commit. `postbox` or `npm start` then starts that build. Once the person installs or pulls another version, or changes the clone, the record no longer fits and their own copy runs. The exception is a copy that can’t read the data folder’s format: agents work in clones, and one edited file would otherwise stop Postbox after an update that raised the format. Then the recorded build runs on, and the terminal says so.
- **The data folder is passed on by its full path,** since a clone may keep its data in its own `data/`. `--fresh` is dropped, or the update would delete every conversation.
- **Optional packages** (Kokoro and `playwright-core`) are used from the installed copy, through a link. They stay at the version installed there, so a release has to work with older ones, or say that the feature needs an install.

### The starter

`postbox` and `npm start` become two processes: a small starter, and the build it starts. The starter waits, passes on Ctrl-C, SIGTERM and a closed terminal’s SIGHUP, and exits as the build exits. If the starter is killed, the build closes. It costs about 55 MB and 40 ms.

- **Why a second process.** Something has to outlive a build that fails to start, and a terminal or a service manager watches the process it started. The old build could stay for that, but it would keep its memory: a process that let go of a large heap still held 521 of 576 MB. Exiting is also what makes sure the old build writes nothing more.
- **It outlives many builds, so its four messages never change.** They are ready, go, start this folder, and what failed (`server/update/channel.mjs`). The last “start this folder” counts, and one with no folder takes it back. A build asks before it closes, so the starter runs the old one again if the close crashes, and a stop that comes meanwhile still stops Postbox. How it starts a build never changes either: `node <folder>/bin/postbox.mjs --started`, with Postbox’s own flags and the channel open. The starter comes from the installed copy, and stays at that version while the builds move on. A build may be years newer than its starter, so a message can’t be added, dropped or given a new meaning. The first released starter is kept as a fixture, and a test in CI has it start and update the current build, for as long as there are updates.
- **One starter runs on a data folder at a time.** It holds a lock of its own, `postbox.starter.lock`, until it exits. Without that, a second `postbox` in the moment between two builds took the folder and its messages, and the next start put the older copy back over them.
- **Only a build it started can send one.** An agent’s process doesn’t inherit the channel. A test has a build’s child write the channel’s own message on every file it could have been given, and the starter hears none of it. It runs on a Mac, and on Linux in CI.
- **`node server/index.mjs` stays one process.** So do `--hosted`, `--finish`, `--move-data`, `--help` and `--version`, and `node --inspect bin/postbox.mjs`, which runs the installed copy, since a debugger attaches to the process it was given. `--version` and `--help` answer for the installed copy, and the sidebar for the build that runs.

### What stays the same for years

A starter of the first version with the button may start a build made years later, and the other way around once someone installs again. So every later release keeps to these:
- the four messages, and how a build is started;
- **before go, a build changes only files at the top of the data folder that an older one reads.** Those are all the starter copies. A release that keeps part of the store in a subfolder leaves the old one’s files there alone until go;
- a build that needs more than five minutes to load says something before they’re over. Any message will do, known or not, and the five minutes start again;
- `postbox.lock`, `postbox.starter.lock` and the `version` and `format` in `format.json`;
- `before-update/`: `update.json`, with the two builds, the installed copy that asked for the update and the names of the files, and `files/`;
- the record in `~/.postbox-builds/`.

Flags are read by the installed copy, so a flag a later release adds works only once that release is installed.

### Going back by itself

**A new build changes nothing outside the data folder, and takes nothing from a person or an agent, until the starter says go.** It says it’s ready once the store is loaded and what the restart cut off is settled. Only after go does it set the schedules, open its port, connect to hosts, start an agent or clear worktrees. Until then it asks a harness for its version and nothing else: a list of models can start a session of its own. A schedule that came due during the update would otherwise wake its agent before go. Hosts matter most here: a host deletes a turn’s output once Postbox says it has it.

**So going back is putting files back.** With the old build gone, the starter takes the data folder’s lock and copies every file at the top of it: the log, the snapshot, `format.json` and the small lists. In three finished test rooms that was under 3 MB, and a 300 MB file took 1.1 seconds to copy on a Mac. If the new build doesn’t get ready, the starter ends it, takes the lock again, puts those files back and removes any new ones beside them. It moves them, so a full disk can’t stop it. The old build then opens exactly the bytes it closed. (One thing outside the folder does change before go: the files a killed Kiro or Antigravity turn left are removed, which the old build would do too.) That holds whatever the new build wrote, and **when it raised `DATA_FORMAT`** too, with no step by hand.

- **If another Postbox has the folder by then,** the starter touches nothing, says so and exits.
- **If the files can’t be copied,** the old build runs on, and says why. A store file that is a link counts as that, since putting it back would replace the link with a file. A link to a folder doesn’t.
- **If the starter is killed while the new build loads,** that build ends once it has the folder’s lock and before it opens anything, so it writes nothing after the next start has put the copy back.
- **If the new build stops starting later,** after it has run once, the terminal says which build it is and how to run the installed copy instead.
- **Ctrl-C while a new build starts** puts the files back and stops Postbox.
- **Files in subfolders aren’t copied.** Lines in a review’s comment file that the log doesn’t name are ignored ([review-threads.md](review-threads.md)). As it loads, a build also deletes files the log has already let go of, such as a deleted conversation’s, and the old build would delete the same ones. But if a faulty new build deleted others, putting the store back wouldn’t bring them back.
- **After go, there’s no going back by itself.** By then agents and the person have acted on it. If it stops later, it stops as Postbox does today.

**One step decides it: renaming the copy away.** Until the copy has lost its name, every start goes back to it and runs the old build, which says that the new one was stopped while it was starting. If the person has installed another version since, that one runs, on the files put back. From then on, none can. And “go” is sent only once that is safely on the disk, so nobody’s message is ever older than that step.

| Step, in this order | If the computer stops right after it, the next start |
|---|---|
| 1. The starter copies the files into `before-update.part`, with the two versions, and syncs them | Ignores and deletes the part. The old build starts, on files nobody changed |
| 2. It renames it to `before-update`, and syncs the data folder | Puts the copy back, renames it away, and starts the old build |
| 3. The new build starts, and says it’s ready | The same |
| 4. The starter records in `~/.postbox-builds/` that the new build runs from now on, and syncs that | The same, and it records the old build again before the rename |
| **5. It renames `before-update` to `before-update.done`, and syncs the data folder** | Starts the new build, on the files as they are. Nothing is put back |
| 6. It says go. The new build takes messages and starts agents | The same |
| 7. It deletes `before-update.done` | The same |

- **The record comes before the rename.** The other way around, a stop between them would start the old build on files the new one may have raised to a newer format, with no copy left.
- **Putting back can be cut off too.** The copy keeps its name, and the list of its files, until every file is back and synced. So it can simply run again, and moves the rest.
- **Any Postbox that knows of the copy puts it back** before it opens the folder, one started as `node server/index.mjs` too. One with no starter then renames the copy away and syncs, before it loads anything, since nobody could go back for it.
- **An older one that doesn’t** could open the folder after such a stop, and take messages. So the copy is put back only while `format.json` names one of its two versions. Each start writes its own version there, so a third one means that someone has used the folder since: then the copy is dropped, and nothing is put back.

| What fails | Postbox after it | What “Update failed” says |
|---|---|---|
| The download, or its check | Runs on, and no turn was held | “v5.93.0 couldn’t be downloaded.” or “v5.93.0 isn’t a release Postbox can verify, so it wasn’t installed.” It can be tried again from there |
| The Node that Postbox runs on is gone, as after an upgrade of Node | Runs on. This is checked before the download, and again right before it closes, since the starter couldn’t start either build | “The Node that Postbox runs on isn’t there anymore, as after an upgrade of Node, so v5.93.0 wasn’t installed. Start Postbox again, and then upgrade.” |
| The new build doesn’t start | The old build, with its data as it was | “v5.93.0 couldn’t be started, so v5.92.0 is running again.” With what the starter said. That version isn’t offered again while this Postbox runs, but can be tried again from there; the next one is |
| Neither starts | Stopped. The data is as it was | The terminal says why |

### How it will be proven

- **With stand-ins, in CI:** a local server in GitHub’s place, and an authority and log the test makes, since the check takes its keys as arguments. They cover each row above, a clone with changes, offline, no newer release, a newer release that comes while the card is open, a request without the token, an altered statement of each kind, a harmful package of each kind, a clone whose config names programs, and a new build that raises `DATA_FORMAT` and then fails. Each row of the steps in “Going back by itself” is tested with a stop right after it, and with a message sent after go, which must still be there. One real signed statement is kept as a fixture.
- **The workflow, without publishing:** a run on a scratch branch packs, signs and runs the check, and makes no release. The check must refuse it for its branch alone, which also shows that a workflow on a branch can’t pass. It leaves a permanent public log entry naming this repository, as every signed release after it will, so it waits for the owner’s yes, which the integrator is asking for. The first real release is the last proof.
- **Live:** one room of real agents, one of them on a host, updated between two real releases. That needs the owner’s go-ahead.

## Going back from `postbox --finish`

If the new build doesn’t start, start the old one on the same folder. That works as long as the new build hasn’t raised `DATA_FORMAT` (`server/store-format.mjs`). Once it has opened the folder, an older build refuses it, and leaves it as it was. So before an update that raises the format, copy the data folder after `postbox --finish` and before the new start.

## What was turned down

- **A process above Postbox that swaps builds,** and brings the old one back by itself. It has to check the new build on a copy of the log, copy the log before a format change, and hold the port. It would be a second long-lived program, for a step that someone at a terminal does with two commands. It’s worth it once updates run with nobody there. **Proposed now, in part:** the button has nobody at a terminal, so it needs a starter (“The starter”). That one holds no port and checks no copy of the log: it copies the store’s files, and puts them back.
- **Agents that outlive the server,** under a process of their own as on a host. Nothing would be cut and no job stopped. But each backend’s pipes, permission answers and jobs would need a protocol that holds between builds, which hosts needed a daemon and its version handling for.

## When to revisit

- A real room’s turns often run past 30 minutes, so the finish mostly ends in a cut.
- Agents lose real work to stopped background jobs: [#1614](https://github.com/HJeon139/postbox/issues/1614) plans jobs that survive a restart.
- Sigstore’s keys or formats change often enough that people have to update by hand (“What proves a download is ours”).
