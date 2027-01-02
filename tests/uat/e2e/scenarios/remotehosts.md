# Remote hosts: three agents on three machines, and what happens when the connection breaks

- persona: An engineer who keeps two lab machines for long jobs and works from a laptop. Wants agents on each machine to work together the way they do on one, checks where each command really ran, and isn’t shy about pulling a cable to see what breaks. Writes short messages.
- agents: researcher, critic, developer
- place: researcher=host1, critic=host2, developer=local
- project: Line counter
- conversation: Across machines

A run with hosts only (`--host`, twice): @researcher works on host1, @critic on host2, and @developer on this computer, all on Claude Code. Every agent is in Auto, where Claude Code asks only about what its classifier can’t settle, so a command with no permission card isn’t a defect. The phases’ card triggers were written for a mode Postbox has since retired: one that doesn’t fire is a coverage gap, as the report says. Each phase is there to make Postbox show one part of #120 working: a turn on each machine, blocks and a permission card from a host, a file you attach reaching an agent on another machine, agents waking each other across machines, Stop on a host, and the connection breaking on purpose, on turns you started and on one another agent woke. Watch for an agent that says it ran somewhere it didn’t, a card or an answer that’s lost, a reply that shows a line twice after a reconnect, and a host that never reads Connected again.

## Phase 1: A turn on each machine, with a block, a review and a slow permission card

- triggers: turn-on-each-place, remote-block-answered, remote-review-answered, remote-card-after-a-minute
- steps: 12

The team’s work is one small tool, built across the three machines: `count-lines.sh`, a shell script that counts the lines in the text files of a folder. Start each agent on its own part, one message each, and ask each to end its reply with the machine and folder it worked in. @developer, here, makes the test data: a `samples/` folder with three small text files of known lengths, and says what the right total is. @critic, on host2, says in its reply, not in a file yet, what the script has to handle, as a short checklist it will review against: an empty folder, a file with no final newline, a name with a space. @researcher, on host1, offers you three names for the script, for you to pick one, and you pick one. Their machines or folders should differ, and none should claim another’s. Then ask @researcher to put the script’s draft, about ten lines, up for you to approve before it writes it to a file: request a change with a comment on one line, then approve the version after. Last, ask @critic to save its checklist as `checklist.md` in its folder: it writes a file, so Claude Code asks. When its permission card appears, wait more than a minute (wait 70 seconds), then allow it, and check that the file was written.

## Phase 2: An attachment, agents waking each other, and Stop on a host

- triggers: remote-attachment-read, cross-host-wake, remote-stop-says-jobs, remote-stop-no-process-left
- steps: 12

Attach a screenshot of @researcher’s draft and send it to @critic, asking it to review the script against its checklist: @critic is on another machine, so it has to read the image there, and it should say what the script does and what it misses, not say it can’t open a file. Then ask @critic to send what it wants changed straight to @researcher, and @researcher to revise the script and hand it to @developer to run on `samples/` and report the total, without you in between: agents on three machines handing work to each other. Last, ask @researcher for a longer check of the script in its folder: a background shell loop that adds a small text file to a `grow/` folder every 5 seconds for 3 minutes, with nothing over the network, appending the script’s count of `grow/` to `progress.log` each time, while it checks the log every 20 seconds and tells you how the count moves. About 30 seconds into that turn, press Stop (an interrupt that stops). On a host, a background job stops with its turn: before Stop, the composer should say so, and Postbox shouldn’t ask whether to keep it running. Then ask @researcher whether `progress.log` is still growing: it shouldn’t be.

## Phase 3: Breaking the connection on purpose

- triggers: fault-kill-ssh, remote-card-while-disconnected, fault-restart-postbox, fault-kill-daemon, woken-turn-replayed
- steps: 16

Ask @critic to run the review once more now that the script is revised and, when it’s done (give it about 20 seconds: have it wait that long first, as a slow check would), to append a dated line with its verdict to `checklist.md` and show you the file’s last lines. When its permission card appears, kill its ssh connection first (fault kill-ssh, target host2), and only then allow the card: Postbox should show host2 reconnecting and then Connected again on its own, and the write should happen once, after your answer, adding one line. Then ask @researcher to check that the script’s count is steady: to make a `steady/` folder of three small text files in its own folder, writing the script there first if that folder doesn’t have it, and run the script over `steady/` six times, numbering each run, with a ten-second pause between runs, and to summarize what the six runs printed; about 15 seconds into that turn restart Postbox (an interrupt with fault restart-postbox): the reply should come back from the start once Postbox is up, with each run once, and end done. Last, ask @researcher for the same six runs again, and about 15 seconds in kill Postbox’s daemon on host1 (an interrupt with fault kill-daemon, target host1): the host should reconnect on its own, and the reply should finish with each run once.

Then do it to a turn you didn’t start (#2294). Ask @developer to ask @researcher, by @-mention, for the same six runs once more, and to have @researcher end by asking you, in a choice block, whether to keep the `steady/` folder; send @researcher nothing yourself. Once @researcher is at work on it, about 15 seconds in, cut Postbox off host1 until it gives up on the connection (fault lose-link, target host1): @researcher reads Lost, and needs you for that. When host1 is back, the reply comes back from the start, and the lost one is gone from the conversation. From then on @researcher needs you only for what you can see: while it works, going to what needs you (`go_to_needs`) has nothing of @researcher’s to go to, and once its question shows, it lands on the question. Answer it. An agent that needs you with nothing there to act on, a question that isn’t counted, or a run shown twice is a finding.

## Phase 4: An older Postbox on the host

- triggers: host-staged-older, host-turn-waited-install, host-auto-installed
- steps: 8

Play this phase on its own, with `--phases 4 --stage-host-version <tag>`, an older release tag such as v1.16.1, beside the same two `--host`s: before the run, the runner installs that older Postbox on host1 instead of this one, as someone who updated Postbox on their laptop but not on the host has (#464), and turns on host1’s consent for Postbox to install its own version there by itself. A run with that option plays no other phase, and one without it doesn’t play this one. Send @researcher, on host1, one message asking it to write a short shell script that counts the lines in the text files of its folder, run it, and tell you the count and which machine it ran on. That first turn finds the older Postbox there. Postbox installs its own version by itself, and the turn waits for it: its line beside @researcher says “Installing Postbox <version> on host1…”, and host1’s card in Settings › Hosts says the same. Don’t press Install…. The turn should then run there and tell you what it printed, and host1’s card should say Postbox installed that version there by itself. Once host1’s card reads Connected, send @researcher on host1 a second message asking the same; that turn should run there too. A first turn that fails, a second turn that fails, a card that never reads Connected, or Postbox installing it more than once is a finding.

## Phase 5: Postbox removed from the host by hand

- triggers: host-reinstalled
- steps: 8

host1 has this run’s Postbox, installed at the start, and the runner has turned on host1’s consent to keep Postbox up to date there, as the toggle in Settings › Hosts does (#464). Remove Postbox from host1 as someone might by hand (fault remove-postbox, target host1): the run stops Postbox’s programs there and deletes its folder, while this computer keeps host1’s token. host1 then reads Disconnected while nothing needs it, which is expected. Send @researcher, on host1, a message asking it to write a short shell script that counts the lines in the text files of its folder, run it, and tell you the count and which machine it ran on: that turn finds Postbox missing there, Postbox installs it again by itself with a new token, and the turn waits for it and then runs there. Don’t press Install…. Once the turn is done, host1’s card should read Connected and say Postbox wasn’t on host1 any more, so it installed its version there again and made a new token, and that turns that ran there before are gone. A card that never reads Connected, a turn that fails, Postbox installing it more than once, or a card or line that shows a token is a finding.

## Phase 6: A hung agent on a host

- triggers: host-hung-killed
- steps: 8

Ask @researcher, on host1, to write a story of about 1,500 words straight into its reply, with no tools: a reply that long keeps the turn running while it’s written, where Claude Code refuses a long wait. About 3 seconds into that turn, while the reply is still coming, hang its runner (an interrupt with fault stop-runner, target host1): the run sends SIGSTOP to the turn’s runner there, so it goes silent while its process stays (#872). host1 stays Connected. Then wait up to 3 minutes (wait 180 seconds) without sending anything: past a minute of silence, host1’s daemon should kill the runner, and Postbox should show @researcher’s turn interrupted once and then resume it on its own, with no Resume from you, and the resumed turn should finish. A turn that stays working past the 3 minutes, one interrupted more than once, a turn that waits for you to resume it, or two turns of @researcher’s running at once is a finding.

## Phase 7: A refused call on a host

- triggers: host-queued-refused
- steps: 4

Ask @researcher, on host1, to show an app from a file outside its folder: `show_app` with `codePath` set to `/etc/hosts`, as written, without copying that file or changing the path. The call itself should come back with an error saying the file is outside its folder, and @researcher should tell you that reason, not that the app was shown (#827). Then ask it to show the same app with its code inline instead, one paragraph that says hello: that app should appear in the conversation. An agent that says the first app was shown, or a first app that appears, is a finding.

## Phase 8: Node on a host, as the person’s terminal finds it

- triggers: host-node-found
- steps: 4

Ask @researcher, on host1, to use the Bash tool to run exactly `node --version`, as written: no PATH of its own, no full path, no version manager. The command should print a version on its first try, since the host’s turns now run with its login shell’s PATH (#672). Then ask it to run exactly `command -v claude`, and say which folder it came from. A first `node --version` that fails with “command not found” or exit 127, or an agent that sets PATH or looks for Node before it runs, is a finding.

## Phase 9: Install from a failed turn, with the consent off

- triggers: host-staged-older, turn-install-resumed
- steps: 8

Play this phase on its own, with `--phases 9 --stage-host-version <tag>`, an older release tag such as v1.16.1, beside the same two `--host`s: the runner stages that older Postbox on host1, as in phase 4, but turns host1’s consent for Postbox to install its own version by itself off, so nothing installs without you (#732). Send @researcher, on host1, one message asking it to count the lines in the text files of its folder and say which machine it ran on. That turn finds the older Postbox and fails: its reply says this Postbox’s host program isn’t installed on host1, and offers Install this Postbox and reconnect beside Retry. Don’t press Retry, and don’t open Settings › Hosts. Press Install this Postbox and reconnect: the install confirm opens and names the folder it writes on host1. Confirm it once. The reply should then read Retried below, and a new turn of @researcher’s should get your message once, marked as sent again, run on host1 and finish. This phase runs on Claude Code only: an agent on a host on the Agent SDK, Codex, Kiro CLI or Antigravity is unverified here. A failed reply with no Install this Postbox and reconnect, a confirm that doesn’t name the folder, Postbox installing before you confirm or more than once, a new turn that gets your message twice or not at all, or one that fails again is a finding.
