# Changelog

Every release of Postbox, newest first. Written by `npm run release` from the commits since the last one.

## 5.98.1 (2027-01-02)

### Fixes

- **checks:** bound the line mapping on huge sources, and drop the lint's 9,999 cap
- **checks:** map a long diagram's lines in one pass, and name lines past 9,999
- **blocks:** refuse an invalid block before its diagrams are parsed
- **checks:** say a diagram went unchecked, not late, when its parser died
- **checks:** give the semicolon hint as a maybe, and only with text after it
- **blocks:** say what a broken diagram shows in each field it's refused for
- **children:** cap how long a temporary agent's close waits for its diagrams
- **checks:** name the source line mermaid means, past front matter and comments
- **children:** tell a starter of a broken diagram in its agent's last reply
- **blocks:** refuse a card whose diagram Mermaid can't parse

## 5.98.0 (2027-01-02)

### Features

- **guide:** ask agents to link the evidence for a claim a decision rests on
- **rail:** draw a temporary agent’s Stop as the square
- **rail:** fold Direct messages under its heading
- **rail:** mark a conversation that needs you with the glyph
- **rail:** put the other projects that need you on one line
- **rail:** show a clock on an agent waiting for its own job

### Fixes

- **guide:** write out evidence with no https address, and keep write_asset in the guide
- **rail:** show work in a side thread by its arrow
- **ui:** keep the page where it is when a dialog closes
- **rail:** keep the version in view while the sidebar scrolls

## 5.97.0 (2027-01-02)

### Features

- **guide:** name the files a room keeps in each turn's facts

### Fixes

- **jobs:** keep the search for a detached process to its name
- **codex:** give Codex a tool’s pictures as files it can open
- **jobs:** say in read_jobs's answer that a detached process isn't listed
- **jobs:** a codex job’s own stop signals neither of two jobs of one command
- **remote:** warn of interception again when a failed start's host key changed
- **remote:** keep only a failed host start's kind on its reply, in Postbox's words
- **jobs:** keep a codex job whose visible shell ps shows otherwise
- **jobs:** end a codex turn's foreground shell when kept jobs tie
- **jobs:** let a codex job's own stop see the agent's other jobs
- **jobs:** prefer the codex shell that runs a job's command exactly

## 5.96.0 (2027-01-02)

### Features

- **models:** keep each harness's list current with no sheet opened
- **models:** read each harness's newest low, medium or high model

### Fixes

- **models:** wait for a listing's CLI to end as Postbox closes
- **models:** stop a harness's listing as Postbox closes

## 5.95.0 (2027-01-02)

### Features

- **backends:** send a tool's pictures to Kiro
- **review:** say in a turn that a review's picture is only named there

### Fixes

- **review:** tell a reviewer which pictures its verdict was given without
- **review:** leave out the line on a picture once its reader has had it
- **mentions:** ask for no absent agent named only inside quotation marks
- **hosts:** read a boot id that can't be read as can't tell, not a reboot
- **hosts:** count a process list without the daemon as unreadable

## 5.94.0 (2027-01-02)

### Features

- **update:** check that a release was built by this repository

### Fixes

- **tests:** put the demo's speed back when a spec file's Postbox stops
- **jobs:** read a command after all of ps's stat padding

## 5.93.0 (2027-01-02)

### Features

- **app:** mark what a live process wrote between turns as background work
- **mcp:** let a live process write between turns into a background period
- **jobs:** let any agent list the room's jobs and stop only its own

### Fixes

- **settings:** answer the disk walk postbox stops as it closes with a 503, not a logged failure
- **jobs:** don't say kept jobs hadn't ended when the shutdown's wait couldn't list processes
- **hosts:** keep kept jobs' records when removal can't list the processes
- **jobs:** word the restart's end of a kept job to fit a shutdown that couldn't stop it
- **jobs:** say when an Antigravity turn ends with its commands' groups unread
- **jobs:** don't wait for a leaving agent's jobs when none was told to stop
- **jobs:** name one background job in the singular when postbox couldn't list the processes
- **jobs:** look again at an Antigravity command's group when ps failed
- **jobs:** keep no job at Stop when the processes can't be listed
- **jobs:** act on no kept job when postbox couldn't list the processes
- **questions:** a message already waiting ends a question's wait as it starts
- **mcp:** say a waiting write between turns is refused once the next turn ended
- **assets:** refuse an asset write whose period ended while it waited
- **questions:** a new message ends the wait on an agent’s own question
- **live:** stall held steps at exit in every thread the process ran a turn in
- **mcp:** refuse a write between turns whose period ended while it waited
- **mcp:** open a background period only for a claude code process
- **claude:** give a resumed agent its current guide and tools
- **mcp:** refuse an update_app between turns that would revise an open review
- **codex:** stop one job by its command alone, never the one command left
- **mcp:** refuse an update_block between turns that asks again
- **mcp:** stamp an update_app between turns with its background period
- **jobs:** reach a job under its live process from a later turn of that process
- **checks:** hold progress steps while the process's snapshot lists work
- **jobs:** place room-jobs' reads, and name a shared job's owner from published state
- **jobs:** answer an agent's own host job in stop_job, and leave runtime.mjs as it was
- **jobs:** tell an agent to stop its own host job with its harness's tool

## 5.92.0 (2027-01-02)

### Features

- **guide:** name a browser an agent can look at its page with
- **rooms:** show the pictures an agent opened under its reply
- **backends:** send a tool's pictures to Codex and Antigravity

### Fixes

- **hosts:** leave a review's pictures the room opened ones would take
- **rooms:** keep an agent's screenshots whose names it built, and past its tests
- **rooms:** show only the pictures an agent made and knows are shown
- **rooms:** give the person's pictures before the ones agents opened

## 5.91.1 (2027-01-02)

### Fixes

- **children:** name the kept paths in a child's note, not its starter's folder
- **children:** wait 5 seconds at most for a host to say which paths git ignores
- **children:** tell a child its task's kept paths are for reading
- **children:** decide each ignored path alone when git refuses the whole ask
- **children:** decide a bold or anchored path in a task without its closing marks
- **children:** end a task's path where another joined to it by a mark starts
- **children:** send a task's ignored path that isn't there yet to the copy
- **children:** read a task's long run of closing marks once
- **children:** rewrite a task's path the copy has, whatever git ignores
- **hosts:** keep an older daemon's refusal of one place ask to that ask
- **hosts:** ask git only in a copy the daemon made, of the repository it came from
- **children:** judge a task's path as written, and find none without a folder
- **children:** read each path in a child's task whole, once
- **children:** keep a task's path to a file git ignores as its starter's

## 5.91.0 (2027-01-02)

### Features

- **settings:** say how much disk postbox uses and how much is free

### Fixes

- **agents:** keep the person's messages in order after a compaction
- **settings:** place the disk walk’s timer and route in their inventories
- **settings:** stop the disk measure's worker when postbox closes
- **settings:** measure a data folder that is a link where it leads
- **agents:** give the person's messages whole again after a compaction
- **agents:** don't give agents a message the person removed

## 5.90.1 (2027-01-01)

### Fixes

- **review:** count every lost picture, and try the last lost one last
- **review:** judge over the whole turn whether lost pictures start another
- **review:** don’t say no turn is coming for an unread picture
- **review:** stop after a picture is lost twice as its turn is sent
- **review:** start no further turn for pictures that can’t be read
- **agents:** remove every limit on agents that wake each other
- **stand-in:** go on deciding for as long as the person is away
- **review:** start a turn for every picture a read asked for

## 5.90.0 (2027-01-01)

### Features

- **quota:** name the pull requests an agent out of quota was watching

## 5.89.9 (2027-01-01)

### Fixes

- **pr-follow:** say a watch its agent's own wait replaced wasn't canceled

## 5.89.8 (2027-01-01)

### Fixes

- **checks-wake:** watch on while the agent is out of quota, rather than queue news
- **claude-once:** take the answer once it's printed, not when the CLI exits
- **checks-wake:** hold a review that asks nothing of its agent now
- **checks-wake:** hold checks that pass again on reviewed work
- **checks-wake:** keep watching a pull request after its wake’s turn

## 5.89.7 (2027-01-01)

### Fixes

- **reviews:** keep picture copies while reads and turns use them

## 5.89.6 (2027-01-01)

### Fixes

- **assets:** tell an agent on a host how to show its picture

## 5.89.5 (2027-01-01)

### Fixes

- **view:** label focused articles from visible children so Firefox names them

## 5.89.4 (2027-01-01)

### Fixes

- **store:** read one held entry without copying and indexing its whole list
- **review:** serve a review's page and read_message only what the event log has heard
- **review:** answer a change that writes nothing once what it was decided on is heard
- **review:** give an answer waiting for the log's sync once it's heard, not as a part
- **review:** hold a review's change decided on an unheard answer with it
- **review:** start no turn from the person's answer before the event log holds it
- **store:** refuse whole a run held for its sync that throws after it emits
- **review:** show the person's answer as done only once the event log holds it
- **review:** sync a new journal's folders beside its file, not after it

## 5.89.3 (2027-01-01)

### Fixes

- **agents:** show update wait for job and failed rows and check after reconnect
- **agents:** explain why queued messages wait during an update

## 5.89.2 (2027-01-01)

### Fixes

- **hosts:** recognize globbed apparmor profile attachments
- **hosts:** let helpers start with existing apparmor profiles
- **hosts:** name the shell for the apparmor instructions
- **children:** name the destination when its sandbox check cannot connect
- **hosts:** show local apparmor advice for restricted user namespaces
- **children:** refuse helpers whose host blocks their sandbox
- **host:** report linux sandbox restrictions during discovery

## 5.89.1 (2027-01-01)

### Fixes

- **guide:** render repo turn facts in prompt scan and clarify review steering

## 5.89.0 (2027-01-01)

### Features

- **cli:** let the turns under way end before Postbox stops, with postbox --finish

### Fixes

- **turns:** wake an agent after a shutdown for background work its message says nothing of

## 5.88.4 (2027-01-01)

### Fixes

- **demo:** the mock researcher defines “observation budget” in the turn that coins it
- **checks:** tell no late check of a retired fork's turn
- **checks:** fold held undefined terms only into a turn in their own thread
- **checks:** fold a lint turn of only undefined terms into the agent’s next turn

## 5.88.3 (2027-01-01)

### Fixes

- **busy-nudge:** tell busy agents the waiting message arrives in full by itself
- **view-app:** say when a repeated call's picture is missing
- **attachments:** give each picture of a message a name of its own
- **mcp:** tell a late call's ended turn by its closed mark
- **remote:** note a host call refused late as the agent going on
- **mcp:** refuse a call whose turn ended before it ran
- **mcp:** bound and cancel a call's wait to learn which agent made it
- **reactions:** trust a call's tool_use id only for the open call it names
- **reactions:** tell a subagent's call from its parent's by its tool_use id
- **mcp:** note a tool call refused late as the agent going on
- **view-app:** send an app's picture to an agent on a host
- **attachments:** give agents the pictures a person attaches, not only their paths

## 5.88.2 (2027-01-01)

### Fixes

- **agy:** tell auto agents in a worktree to run git again rather than read .git
- **agents:** name a child's refused step and the failures after it, whatever its last step
- **agy:** go on once after a refused call that later calls followed
- **stand-in:** find the person’s words in long rooms via an index

## 5.88.1 (2027-01-01)

### Fixes

- **claude:** keep a report owed for a background agent stopped with TaskStop

## 5.88.0 (2026-12-31)

### Features

- **codex:** keep an agent free while its background command runs

### Fixes

- **codex:** keep an earlier turn's subagent out of a later turn's reply
- **codex:** wake on a command that ends unheard, and keep its output out of git
- **server:** wait at shutdown for a process between turns to exit
- **codex:** show a one-word command without its shell wrapper

## 5.87.40 (2026-12-31)

### Fixes

- **agy:** wake on a command that fails at once, and keep its output out of git
- **agy:** tell agents to run long commands in the background

## 5.87.39 (2026-12-31)

### Fixes

- **agents:** keep a refused command's underscores, and skip a refusal answered after
- **agy:** give the cause agy gave when it can't use Auto
- **agents:** find the refused step in the helper's last turn, past the adapter's own notes
- **agy:** know a fall back from Auto by the words agy writes to stderr
- **agents:** don't blame a refused step for a stop or another failure
- **agy:** keep a host's quota line whole within the protocol's limit
- **agy:** reword refusals agy reports as errors, and keep the quota line last on a host
- **agy:** word an Auto fall back from the host's log, and tell the parent in every result
- **agy:** tell a temporary agent's parent when its turn ended at a refused step

## 5.87.38 (2026-12-31)

### Fixes

- **work:** count only a resumed turn's own tokens on Codex and Antigravity
- **work:** count Codex and Antigravity turns' tokens

## 5.87.37 (2026-12-30)

### Fixes

- **agy:** don't give agy's “interrupted” as why a hung turn failed
- **agy:** mark give-up stop only when signal reaches a live process
- **agy:** pause give-up wait across host reconnects and preserve completed turns
- **agy:** end hung turns after agy gives up on retries

## 5.87.36 (2026-12-30)

### Fixes

- **hosts:** a host's short name holds its whole hostname, and never another computer's name

## 5.87.35 (2026-12-30)

### Fixes

- **page:** don't load over a review someone is in the middle of
- **review:** keep selected words selected as updates land

## 5.87.34 (2026-12-30)

### Fixes

- **view:** round the view's own scrolls to a whole pixel

## 5.87.33 (2026-12-30)

### Fixes

- **review:** say what to do about a file no longer kept, in words that fit the reader
- **review:** a session's asks for earlier revisions lapse past 20, as its other asks do

## 5.87.32 (2026-12-30)

### Fixes

- **uat:** name a variable every run’s agents have for a login profile to test
- **uat:** stop a run at once on settings that aren’t a file, and pin the guard’s untested rules

## 5.87.31 (2026-12-29)

### Fixes

- **needs:** keep the pane's width on a jump, and don't skip an ask
- **needs:** leave the left panel showing when a jump opens the pane
- **needs:** keep the thread open when you go to an ask in its conversation

## 5.87.30 (2026-12-28)

### Fixes

- **reply-back:** log a failed wake of the reviewer instead of leaving it unhandled
- **reply-back:** the line about a fix names the turn's last commit work records
- **reply-back:** the line about a fix rides the reply's own entry
- **reply-back:** a fix made on the reviewer's answer carries a line into its turn
- **asked-report:** a turn that took a final-commit note asks for the person

## 5.87.29 (2026-12-28)

### Fixes

- **live:** give back what a turn took when its live process never takes its message
- **claude:** record a task a waiting cli turn starts, so its end reaches that turn
- **claude:** show a waiting report turn's subagent calls to the permission check at once
- **claude:** post a report turn the cli starts while a postbox turn holds the agent

## 5.87.28 (2026-12-28)

### Fixes

- **reactions:** hold an ending reaction once for an answer to an ask made for the person

## 5.87.27 (2026-12-27)

### Fixes

- **ledger:** mark left a commit its own command amended or rebased away
- **agents:** size the review note by every commit of the turn
- **agents:** send no review note for a size Postbox couldn't count
- **agents:** read the review note's items back from the newest
- **agents:** ask steps the person put off as a question of its own
- **agents:** count a note's report only after the last step, by its own mentions
- **agents:** read more to come and a put-off review from the person's own words
- **agents:** count a note's report by the words after the last step, wherever they go
- **agents:** hold an ending reaction until a review note's report reaches the person
- **agents:** count "another agent needn't review it" as the person's waiver
- **agents:** give the review note only the words after the last tool call
- **agents:** ask the review note's questions by name, as yes or no
- **agents:** show the review verdict choices in valid json quotes
- **agents:** check handoffs by who gets the reply after a wake
- **agents:** check the commit antigravity lands at the end of a turn
- **agents:** privately prompt the author to get the final fix checked

## 5.87.26 (2026-12-27)

### Fixes

- **work:** walk a pushed commit to one remote tip, not every one that holds it
- **work:** leave a commit git can't walk out of the next batch, and ask it alone
- **work:** read a remote tip from the ref field, not anywhere in branch's line
- **work:** walk a pushed commit to the remote tips branch --contains named, after a --
- **work:** walk only a commit branch --contains calls pushed, and read the rest as main does
- **work:** a commit whose history git can't walk reads as unknown, not pushed

## 5.87.25 (2026-12-27)

### Fixes

- **settings:** close a host's confirm whose step fails once its host is gone
- **settings:** redraw the project list at once, and never under a press
- **settings:** close a gone host's confirm, and hold its removal until heard
- **settings:** drop a deleted project's row from Settings opened meanwhile
- **settings:** hold a project's delete until the page hears it go

## 5.87.24 (2026-12-27)

### Fixes

- **stop:** the stop question's row answers the newer of its two copies
- **stop:** a refused idle answer clears its question as written, not as published
- **stop:** a retiring process's idle stop asks no question without a last turn
- **stop:** the stop question's row answers the question asked last
- **stop:** the idle stop's question acts only while its process is still idle

## 5.87.23 (2026-12-27)

### Fixes

- **app:** only an uncanceled right-button menu ends a mouse's or pen's press
- **work:** a commit whose object goes during a batched read is unknown, not pushed
- **remote:** the stopped codex turn's note says when the next message asks the host again
- **remote:** a codex turn resumes once more when its own left-over ended just after codex refused
- **remote:** a codex turn refused again after its take-back names the turn that holds the thread
- **app:** a mouse or a pen press ends as its menu opens
- **remote:** the next codex turn takes its thread back from its own left-over turn
- **work:** ask once about a recorded repository that is gone or lacks the commits
- **work:** read a commit in its repository when a new one took its worktree's path
- **work:** match a branch by repository only when both entries recorded one
- **work:** read a checkout's recorded commits together, not one git process each
- **work:** read a removed worktree's commits in its repository
- **work:** match a commit's place on its branch by repository, not branch name alone

## 5.87.22 (2026-12-27)

### Fixes

- **stop:** an answer to stop's ask stops nothing once its turn has ended
- **hosts:** retry and reconnect look held exactly while a press sends nothing
- **hosts:** Retry now and Reconnect take the host's step hold
- **settings:** one delete per project, whichever of its confirms is pressed

## 5.87.21 (2026-12-27)

### Fixes

- **claude:** stop only the live process still registered at an early stop
- **claude:** end the live process on a stop while its turn reads pictures

## 5.87.20 (2026-12-27)

### Fixes

- **settings:** never say a room deleted from its own form was deleted elsewhere
- **settings:** say a room is gone when it's deleted with its form open
- **hosts:** turn on Save in a host editor opened again once the host step is stored
- **settings:** move Appearance's controls and keep-up-to-date only when what's stored changes
- **settings:** hold Delete project with aria-disabled, and close only a confirm still open
- **hosts:** hold one step per host, whichever confirm or press starts it

## 5.87.19 (2026-12-27)

### Fixes

- **remote:** keep a set-aside break lock whose record can't be read
- **remote:** name the install script's set-aside break locks afresh each time
- **remote:** let a break lock set aside with no record hold nothing
- **remote:** place the start lock whole, with its record, on a remote host
- **remote:** finish a completed turn after its acknowledged logs are cleared
- **remote:** name the log in read errors before deciding to retry a held line
- **remote:** advance the input offset before releasing the next held line

## 5.87.18 (2026-12-27)

### Fixes

- **quota:** take no held mark on a refusal again after its reset
- **quota:** let a confirmed reset beat an estimate, and estimate the soonest
- **quota:** keep a reset still ahead when a refusal gives no time

## 5.87.17 (2026-12-26)

### Fixes

- **work:** flag an old detached commit though a later detached one stays on a branch
- **work:** try a failing host once per read of Work
- **work:** keep observe answers out of the daemon’s kept place answers
- **work:** keep the cache of pushed commits for Work’s reads
- **work:** flag old unpushed work that left its branch again
- **work:** flag neither a rewritten commit nor a pushed one with its branch deleted
- **work:** don’t make each Work read wait on a host that didn’t answer
- **work:** keep read_worktrees within the tool list and guide budgets
- **work:** observe recorded commits in their worktrees
- **work:** expose the room worktree registry
- **reactions:** a progress block never counts as the answer to the person
- **hosts:** a confirm done after Escape catches focus that fell to the page
- **hosts:** send a short name put back after a lost save
- **hosts:** a confirm's step that succeeds after Escape leaves focus alone
- **hosts:** the Hosts confirms' Install and Remove wait with aria-disabled
- **settings:** a room's stand-in switch shows what another page turned it to

## 5.87.16 (2026-12-26)

### Fixes

- **claude:** a message whose process dies as its turn begins starts one of its own
- **agents:** pace reads old figures by their reset, and nearly used up follows the pace
- **claude:** let a held message in once the report it waited for has come
- **agents:** the picker paces each harness's quota to be about used up as it resets

## 5.87.15 (2026-12-26)

### Fixes

- **settings:** put a switch back when its answer is lost, and let the stand-in follow the stream
- **settings:** leave a switch as turned when its save's answer is lost
- **hosts:** a keep-up-to-date refusal goes to the editor the toggle was turned in
- **settings:** one form's lines that throw no longer stop the others' repaint
- **settings:** an older answer no longer sets what Backends' number falls back to
- **hosts:** a host's save answer moves focus only when focus is in its editor
- **hosts:** a keep-up-to-date refusal shows under the host's toggle in Settings opened again
- **settings:** an older settings answer no longer puts an older value back
- **hosts:** a keep-up-to-date refusal after moving to another host names the host
- **rooms:** a room's stand-in refused goes back to what's stored
- **settings:** Appearance's controls go back to what's stored when refused, and say why
- **hosts:** an older save's answer no longer puts older values back
- **hosts:** a refusal that lands after a later save says it's about the earlier one
- **hosts:** a host's Save waits with aria-disabled, and keeps focus as it turns on
- **settings:** one stream listener for every form's other-page lines

## 5.87.14 (2026-12-26)

### Fixes

- **remote:** drop a breaker's own break lock when a lock set aside can't be removed
- **remote:** keep a live breaker's break lock when breaking a stale one on a host
- **remote:** settle a held line lost in a drop only on the line or on in.jsonl's caught-up

## 5.87.13 (2026-12-26)

### Fixes

- **settings:** save a value put back, and keep another page's change apart from the person's own
- **personas:** Use theirs on a run field or Tools puts focus on that field
- **personas:** a change off the mock to a real backend checks the folder the mock kept
- **settings:** notices only on fields the person changed, with the other value and Use theirs
- **personas:** a tool turned off and on again is no change, so it isn't sent
- **personas:** a move sends no folder the person didn't change, and the server checks the stored one
- **settings:** a form opened again doesn't re-send a hanging save's field another page changed since
- **profile:** after a save, Profile starts from what the server stored, not the text sent
- **settings:** a lost answer leaves a form saving on its own alone, and puts back what's stored now
- **settings:** save only the fields a form changed, and keep what the person typed
- **profile:** PUT /api/me changes only the fields it's sent

## 5.87.12 (2026-12-26)

### Fixes

- **app:** let only a touch wait for what else is down as a press ends
- **app:** a lost touch lift or Space keyup holds no later press
- **app:** a press that takes over from a lifted touch holds for HOLD_MS of its own
- **app:** a touch that lifts with no click ends no press while Space, a mouse or a pen is down
- **app:** a press counts only its own fingers, so one resting elsewhere holds nothing

## 5.87.11 (2026-12-26)

### Fixes

- **settings:** keep every save in Settings from undoing another
- **hosts:** show a refused host save in its editor opened again
- **hosts:** let only a host save's own answer say it was saved
- **hosts:** end a host's save once the stream brings what it sent
- **hosts:** turn a host's Save on in place when its save is answered
- **hosts:** hold a host's Save while its save is on its way, in any editor of it
- **hosts:** answer a host's save with its event's seq, and fold in by it
- **hosts:** a host's late answer acts only on the editor it was sent from
- **settings:** Appearance follows a late answer and settings events in place
- **settings:** announce the temporary-agents refusal as it appears
- **settings:** repaint a tab after its save only in the visit that sent it

## 5.87.10 (2026-12-26)

### Fixes

- **app:** give a long app its full height when a resize puts the cap a pixel from the held one
- **app:** stop asking an app put at the cap for its height once its window is the cap
- **app:** measure a review app put back at the cap only once its frame is there
- **app:** measure a review app again only once its held height is applied
- **app:** hold a review app's new height while a press is down
- **app:** wait again for an app check that starts while a press holds an app's mount

## 5.87.9 (2026-12-26)

### Fixes

- **claude:** don’t take a leftover turn’s result for the answer to a message
- **claude:** close stdin when a stopped task’s end comes after the turn’s result
- **claude:** don’t take a job’s report for the echo of a message written to the agent
- **claude:** count a report given to a running turn, and none for a task the agent stopped

## 5.87.8 (2026-12-26)

### Fixes

- **reactions:** stop counting a progress block shown before a look as the answer
- **reactions:** hold a question the person sends to every agent like a direct one

## 5.87.7 (2026-12-26)

### Fixes

- **reactions:** note each tool call once, where its tool runs
- **reactions:** keep a subagent's held reaction from using up its parent's hold
- **reactions:** count off a subagent's ending reaction the tool held open
- **reactions:** reset the words before a look even when the look failed
- **reactions:** count a view_app that shows the person a card as acting
- **reactions:** treat ask_advisor as a look, and test every look
- **reactions:** treat view_app as a look, not as the person's answer
- **reactions:** say what's true when a reaction holds a turn that may have answered
- **reactions:** count only words since the last read, and per question, as the answer
- **reactions:** keep a reaction from ending a turn that owes the person its answer

## 5.87.6 (2026-12-26)

### Fixes

- **app:** end a touch's press TAP_MS after its last finger lifts, not its first
- **app:** keep a press held when Space or a mouse goes down soon after a touch with no click
- **app:** keep a second press held when the last touch had no click
- **app:** name the press's new callers, and the file drawMath is in
- **app:** end a touch's press at its tap's click, not as the finger lifts
- **app:** wait for a press's end only for a picture whose size it holds
- **app:** lay the page out once per press, however many pictures load
- **app:** show and time a picture that comes into view under a press once the press ends
- **app:** hold a loading picture's and a diagram's height while a press is down

## 5.87.5 (2026-12-26)

### Fixes

- **blocks:** drop a review's previous text on a revision of its files alone
- **blocks:** offer a review's id and files alone in update_block's schema
- **blocks:** place a skipped file where a review names it on files alone
- **blocks:** drop a review's outcome when its files alone ask again
- **blocks:** let update_block change a review's files by its id alone

## 5.87.4 (2026-12-26)

### Fixes

- **tools:** let a run that passed exit 0 when its heavy slot is gone at release
- **tools:** stop a leftover heavy-slot waiter file from holding up a free slot
- **tools:** count the heavy-slot waiters ahead before looking at the slots
- **heavy-lock:** drop the dangling colon when nothing is held, and document the order
- **heavy-lock:** give the slot to the run that has waited longest

## 5.87.3 (2026-12-26)

### Fixes

- **uat:** count a job left on a host, or by an agent’s own command, as one that wakes its agent
- **uat:** wait for a background job that will wake its agent before a run moves on
- **claude:** keep the job of a command moved to the background after it printed something

## 5.87.2 (2026-12-26)

### Fixes

- **settings:** repaint after an Appearance save only while Appearance is open
- **hosts:** fold a save's answer in only while the page holds the entry it saved
- **settings:** guard save folds, held-commit answers and blur sync
- **settings:** keep settings fields steady on save and live events

## 5.87.1 (2026-12-26)

### Fixes

- **uat:** start a run’s Postbox with the checked environment alone, and check what an agent gets
- **uat:** check Claude Code’s settings for credentials too, and tell a credential’s name better
- **uat:** refuse a git-remote run with a --host
- **uat:** refuse a git-remote run with an agent on another harness
- **uat:** give a run only the variables on a list of what it needs
- **uat:** keep the ssh agent from the agents of every run

## 5.87.0 (2026-12-26)

### Features

- **review:** read a review's picture as an earlier revision showed it

### Fixes

- **lint:** flag a history note followed by “to” unless a file's name follows it
- **review:** an ask for an earlier revision's pictures isn't evicted
- **review:** say what to do when an earlier revision's file is no longer kept
- **lint:** fail a new long comment even when another got shorter
- **lint:** find a note of where code came from anywhere in a sentence
- **review:** keep an earlier revision's pictures apart, and name only reads that give one
- **review:** a tidy that waited on the store leaves a copy a turn now holds
- **review:** a picture named as unchanged, asked for again, still comes
- **review:** the earlier-revision ask reads the session as held writes leave it
- **review:** name the read that returns a picture left out, and the next turn once
- **tools:** read_message says again to report a pending check rather than wait
- **review:** a read's turn holds the copy it gives by path, so opening it needs no card
- **review:** keep what a reviewer had when a read asks for a picture again
- **review:** record files-given for a picture named with a file its turn may open

## 5.86.0 (2026-12-26)

### Features

- **hosts:** keep a host's name whole, with the person's short name as its alias
- **hosts:** a hostname whose first 8 characters are taken goes by its last 8

### Fixes

- **hosts:** a host takes no name another host has or would go by
- **hosts:** name a host reached by an IP address by the hostname it gives

## 5.85.4 (2026-12-25)

### Fixes

- **window:** paint the spacer below in the next frame after a measure

## 5.85.3 (2026-12-25)

### Fixes

- **agents:** keep an apostrophe inside a word in a picker's quoted reason
- **server:** say what a close waits for when a signal comes again
- **children:** tell a staying agent's starter to switch its model by ending it and starting another
- **agents:** test a pick's timeout end to end, and strip every look-alike quote from quoted words
- **blocks:** refuse a block's field sent beside the block, such as a review's files
- **app:** hold a reply's redraw while a press is down on the page
- **jobs:** record a job already gone at a shutdown as ended, and say the shutdown's wait
- **server:** close once however many signals come
- **jobs:** wait at a shutdown for the kept jobs it stopped to end
- **jobs:** wake a left job's agent after a shutdown or a crash, and take back its note at its end
- **jobs:** wake an agent once when a job its own command left running ends

## 5.85.2 (2026-12-25)

### Fixes

- **checks-wake:** start a wait's checks where its last wait last read them

## 5.85.1 (2026-12-25)

### Fixes

- **agents:** keep a run script's `:` only for npm, pnpm, yarn and bun

## 5.85.0 (2026-12-25)

### Features

- **agents:** pick a helper's harness, size and effort from its task when its parent names no model

### Fixes

- **agents:** say a pick ran out of time in Postbox's words, and record the owner's ruling
- **agents:** keep main's headroom clause without a pick, and quote the picker's words as its own
- **agents:** make the picker true where it can't pick, and fall back as a start would without it
- **agents:** pick for a Claude Code agent on a host on a lean harness there, or not at all
- **agents:** make each pick the leanest one call a harness has
- **agents:** give the picker 15 s, not 45, before a helper starts as its parent runs

## 5.84.0 (2026-12-25)

### Features

- **review:** read_message’s pictures gives a review’s named pictures again
- **review:** the reviewer’s line says a verdict given without the pictures
- **review:** keep with an agent’s verdict whether it had received the review’s pictures

### Fixes

- **review:** a picture sent as a part is named with no path
- **review:** a turn’s line for a picture to open names its review in place
- **review:** a named read’s turn carries the picture, though it’s unchanged
- **review:** a turn notes what it holds of all its reviews in one session write
- **review:** a review with no pictures makes no picture work or record
- **review:** a typed copy and its check read the picture a chunk at a time
- **review:** a hosted reply’s lost pictures can be had again, and a failed ask keeps them
- **review:** a typed copy’s failure with no file system code is logged
- **review:** a picture unchanged since an earlier revision isn’t sent again
- **review:** a read’s pictures are its reader’s, so no later reread gives them again
- **review:** an author’s read gives none of its own review’s pictures
- **review:** a comment verdict’s pictures line says “commented”
- **review:** a turn start reads only the open reviews, and asks from its own record
- **review:** a picture’s path is resolved once, at its turn’s handoff
- **review:** a verdict given the pictures only as files says files-given
- **review:** a picture that couldn’t be read just now is tried again
- **review:** a picture only named isn’t counted as received
- **review:** a review ask enters the reviewer’s live Claude process at once
- **review:** keep a picture check only once its file’s last change has settled
- **review:** a review picture’s path comes from its review’s folder, not the attachment
- **review:** check a typed copy’s bytes once per file, not every turn start and read
- **review:** index a conversation’s reviews so a turn start reads only them
- **review:** a read gives no picture its reader has at that revision, and names it instead
- **review:** a reread asks for no picture its reader has, and an author for none of its own
- **review:** a review’s pictures reach the agents asked to review it

## 5.83.5 (2026-12-25)

### Fixes

- **app:** hold an app's frame and height while a press is down on the page

## 5.83.4 (2026-12-25)

### Fixes

- **hosts:** read this computer's git once Postbox listens, not before the port is bound
- **hosts:** give Copy only to the git problems, whose words are all Postbox's
- **hosts:** give a host problem's commands with Copy, and check this computer's git in UAT
- **remote:** name only git's version, and the macOS steps that still work
- **remote:** say in each host's card when this computer's git is too old to move work
- **remote:** say in a host's status when its git is too old for a temporary agent

## 5.83.3 (2026-12-25)

### Fixes

- **worked-past:** keep a failed checks wake that carried GitHub's news as the agent's need

## 5.83.2 (2026-12-25)

### Fixes

- **schedule-tools:** say where a first wait's checks start after a last wait that couldn't read them
- **checks-wake:** keep a first wait first until a read of the checks
- **schedule-tools:** say where a later wait's news starts in one way
- **checks-wake:** hand on the last wait's status baseline through a checks outage
- **checks-wake:** quote the couldn't-read reason
- **checks-wake:** hand an all-failed wake’s since and told on to the next wait

## 5.83.1 (2026-12-25)

### Fixes

- **agents:** move focus after End only by keyboard, and to the starter's row itself
- **agents:** read End's starter at the press, before its row can leave
- **agents:** move focus to the starter's row after End by keyboard
- **agents:** name the starter whose uncommitted work a passed-up branch starts from

## 5.83.0 (2026-12-25)

### Features

- **children:** tell each turn how many places are free on each computer

## 5.82.0 (2026-12-25)

### Features

- **children:** let a temporary agent stay after its result, until ended or idle a day

### Fixes

- **side-line:** offer Retry only while the agent waits, not while it works again
- **children:** hold a temporary agent with an owed failure as one still failed
- **children:** end a staying agent's idle day past a notice waiting for it
- **children:** let a notice waiting for a staying agent hold no temporary starter
- **agents:** hold a staying agent's Stop under the keyboard's focus too, and pin End
- **children:** name the reader's folder in a leaving staying agent's commands
- **children:** hold a temporary starter through its staying agent's answer
- **children:** close a temporary agent that still owes a failed turn as failed
- **children:** don't hold a temporary starter on a staying agent that has given its result
- **children:** leave staying agents in the room on their starter's stop, and steer cleanup
- **agents:** keep a staying agent's Stop under the pointer as its turn ends
- **children:** end an idle staying agent only with its row's End
- **children:** word a staying agent's leaving, refusals and tool text for one that stays
- **children:** say a staying agent's folder is on the computer it works on
- **agents:** say End on an idle staying agent's row, and wrap its idle time
- **children:** end nothing with a second Stop while a staying agent's turn exits
- **children:** start a staying agent's idle day again at any turn's end
- **children:** tell a stopped starter its staying agent left, with the branch
- **children:** check a host's close of a moved agent as closeAt checks one, and end a refused bundle
- **children:** leave out only the rules copies Postbox wrote for a moved agent
- **children:** keep no empty folder of a temporary agent's, such as the one Postbox made
- **stop:** count the nested agents' background jobs in Stop's question
- **children:** say a promoted copy of its starter is a copy of itself
- **children:** clear a staying agent's idle end when it's made a room agent
- **threads:** name a staying temporary agent where it spoke or answers after its result
- **children:** say a staying agent's idle time in words that fit its row
- **side-line:** offer Retry on the line while a failure is still the person's
- **needs:** a failure of a turn Claude Code started itself is never the person's Retry
- **needs:** a turn whose message its process never took isn't working again
- **stand-in:** read the session's own rule for a failure its agent worked past
- **needs:** keep a failure the person's need while its turn carried someone's message
- **needs:** a later turn that ends well ends an agent's failed state

## 5.81.0 (2026-12-25)

### Features

- **agents:** tell a running turn of a long command its kin started since
- **agents:** list a command that holds its turn, on every harness
- **agents:** show each agent the long commands its kin run on its computer

### Fixes

- **wakes:** treat every double quote mark in GitHub text as one
- **quota:** wake only a teammate that can start a turn
- **wakes:** clean why a read failed before it reaches the wake's note
- **wakes:** count a news read gh exits from with an error as a miss, not as no news
- **codex:** count a steer with no answer in ten seconds as not taken
- **children:** say a parent's later messages in short after a turn's first note
- **agents:** show two words only after known programs, past known wrapper flags
- **quota:** wake one able teammate when no agent asked, and close asks by time
- **agents:** show the program and two words, past wrappers like sudo
- **agents:** show what a command runs, never its arguments
- **agents:** read watch only as a command, bound the cut, mask more shapes
- **agents:** tell only as a call that holds the turn starts
- **agents:** leave out only a whole waiting command, and mask secrets anywhere
- **agents:** a shell call sent to the background sets off the tell too
- **agents:** leave out only a loop that sleeps, not any command with a sleep
- **agents:** say "under a minute" for a command just started
- **agents:** leave a waiting loop out of what kin run
- **agents:** keep turnFacts' comment within the comment lint
- **quota:** read only open asks, wake within reason, and say it's back before the work goes again
- **wakes:** say a checks wake's answer spares a look only at what wakes it
- **wakes:** quote GitHub text in the wake note safely
- **wakes:** wake a first wait on a pull request with no checks at its first read
- **quota:** tell the room of every agent a refusal marks out, a helper's parent too
- **quota:** wake a teammate even when the refused turn took no agent's message
- **quota:** tell the room who is out of quota and what it had under way
- **wakes:** keep where a checks wake's news ends only while the wake still waits
- **guide:** tell Codex and Antigravity agents to call schedule_wake again after their checks pass
- **wakes:** ask GitHub for a checks wake's news from the second before it starts
- **wakes:** a later checks wait starts from the commit statuses its last wait last read
- **wakes:** only reviews from people with write access wake it
- **wakes:** mark GitHub text in the wake note as GitHub's
- **wakes:** a commit status unchanged since a wake's first read isn't news
- **wakes:** report checks that failed before an agent's first wait on a pull request
- **wakes:** say schedule_wake wakes at a review or a label change, not "at a review or label"
- **checks-wake:** read the checks and the reviews on their own, and name the one that failed
- **checks-wake:** don't count no checks as news once a wake has a since
- **checks-wake:** start a checks wake's news from the agent's last wait on the pull request
- **checks-wake:** count a check with no end time as new, so commit statuses still wake
- **checks-wake:** wake an agent at a review or label change on its pull request

## 5.80.2 (2026-12-25)

### Fixes

- **threads:** keep the Threads page's place on Back
- **app:** make the sidebar's Agents section read-only; select and drag in the Members list
- **threads:** open the Threads page at its top, on the newest thread

## 5.80.1 (2026-12-25)

### Fixes

- **agents:** end the ring's label with a period in the agents section
- **children:** order a lost task against later deliveries by arrival time
- **children:** close a child whose task a restart failed as failed, not done
- **turns:** leave a fresh entry its one resend after a clean shutdown
- **turns:** keep an entry's one resend across a clean shutdown

## 5.80.0 (2026-12-25)

### Features

- **guide:** steer an agent to one independent review before it calls a change ready

### Fixes

- **children:** name each of a parent's later messages once, and only where it was taken
- **children:** tell a temporary agent at work of its parent's later message
- **guide:** have the reviewer compare the nearest ordinary cases and check moved claims
- **guide:** cut the independent-review section by a third, sent only with a change to hand over
- **guide:** count a review only by its list of files read whole and what it ran, checked
- **guide:** give an agent with one harness its independent review from a fresh agent on it
- **guide:** ask for the independent review only for handed-over work, with a harness to name

## 5.79.0 (2026-12-25)

### Features

- **items:** answer the person’s messages before a place, from their index
- **composer:** Up and Down recall the person’s earlier messages

### Fixes

- **composer:** recall at the box’s very start and end, from the server’s index

## 5.78.0 (2026-12-25)

### Features

- **agents:** a click on an agent's ring goes to its latest message
- **agents:** show each harness's headroom and a sizing line when an agent picks a helper

### Fixes

- **agents:** the ring's button takes its name from the ring it shows
- **composer:** repaint the composer when settings change, so the suggestion setting applies at once
- **agents:** say the size rule in each turn, not in start_agent's model
- **agents:** give headroom only with a choice, age each window, and say the size rule once
- **agents:** mark a harness out only when its own limit is used up
- **agents:** list only each harness's own pool in a helper's headroom
- **agents:** route worktree-sweep through queueOf and share race test helper
- **agents:** serialize worktree removal and sibling callers in repo queue
- **children:** refuse a review update made through any of its reviewers
- **children:** leave who approves a review to its author after a child's update
- **children:** treat a temporary agent that updated a review as its author as its author
- **children:** refuse an update as a review's author from one of its reviewers
- **children:** check a child still works for its parent as its update is written
- **children:** let only Postbox record whose temporary agent an agent is
- **children:** leave an answer its parent hasn't read to the parent
- **children:** let a child's reply that gives the person their turn back need them
- **children:** act only for a starter in the child’s own conversation
- **children:** refuse a child’s update once its parent has left
- **children:** let a child’s revision of its parent’s review need the person
- **children:** refuse a child’s change to who must approve its parent’s review
- **children:** let a temporary agent update its parent’s review blocks

## 5.77.1 (2026-12-25)

### Fixes

- **children:** keep a folder git lists with what's in it once, not twice

## 5.77.0 (2026-12-25)

### Features

- **children:** keep what a temporary agent leaves that git ignores

### Fixes

- **children:** keep a moved temporary agent's own files only, where it worked
- **children:** note a host before its close, and read an older daemon's refusal at once
- **children:** keep fast over many files, and clear a host's kept files with the room
- **children:** keep no installed packages or links, and clear kept files with the room

## 5.76.0 (2026-12-25)

### Features

- **children:** start a temporary agent on another computer with start_agent's computer
- **composer:** suggest the person's next reply in an empty composer, from the stand-in's reading
- **stand-in:** answer a wait on the away person after an hour, from their past decisions

### Fixes

- **stand-in:** never say a message woke an agent its words only wait for
- **stand-in:** never wake an agent the person stopped, and say whom a message woke
- **stand-in:** hold a failed turn the person wrote after, as any wait they have seen
- **stand-in:** wake the agent a message is for past an old failure, and each agent it names
- **stand-in:** retry a failure the person wrote past; a reply after it is the quiet end
- **stand-in:** give a retried turn the stand-in's words, and check the room again in its send
- **stand-in:** retry a failed turn after the hour, and let no waiting agent keep the room from it
- **stand-in:** tell agents the stand-in answers choices and forms, and a confirm waits for them
- **children:** refuse a local rule for a host-copy child, which never reads it
- **children:** give a host-copy child the folders the person added, and list no project folder
- **children:** keep a temporary agent on a moved copy from being made a room agent
- **children:** give a turn in a host's copy no folder of this computer's project
- **children:** stop a host parent's ask rules, as its allows, at the computer's edge
- **children:** read a Codex config's escapes in pairs, so an escaped backslash passes
- **children:** count no copy moved from a host among this computer's copies
- **children:** hold a child here to its host parent's asks and denies, not its allows
- **children:** let a child here in a host's copy read review files in its copy only
- **children:** offer a child here in a host's copy no Always allow, and save no rule for it
- **children:** refuse each Antigravity turn of an agent in a host's copy, not only its start
- **children:** refuse a Codex config string with an escape TOML 1.0 doesn't have
- **children:** read a child's rules in a host's copy from the sources its turns load
- **children:** let a child grant nothing from the computer its parent is on, when it runs on another
- **children:** read a Codex config only in forms parsed in full, and refuse any other line
- **children:** close a moved child's work only once its process has exited
- **children:** check Codex's trust again at each turn of a child here in a host's copy
- **children:** pass a host's copy on to a child's own children here
- **children:** let a host's agent start a child on this computer
- **children:** read the Codex folder a child's Codex finds, from the environment it runs with
- **children:** refuse a Codex config that writes a trusted project in a form the check doesn't read
- **children:** name the harnesses that can when a host's agent asks for an Antigravity child here
- **children:** start a Codex child here of a host's agent only if Codex trusts none of its folder
- **children:** name a moved child's setup changes by the one list the checkout and the close use
- **children:** start a child here from a host's agent with the project's own settings off
- **children:** name what a child's result left out of what sets up agents, in any case
- **children:** say how out of a computer name two computers share
- **children:** keep a parent's snapshot while another child of it is still at work
- **children:** name the parent's repository in a moved child's result, and the setup it changed
- **blocks:** advertise an id by its pattern alone, which already bounds its length
- **composer:** log a throw after a suggestion's ask instead of leaving it unhandled
- **stand-in:** answer what the agent asked, never correct how it asked the person
- **composer:** suggest one at a time for recent leaves, select a taken suggestion, skip topic leaves
- **composer:** never ask a harness that can't answer one turn on its own for a suggestion
- **composer:** log a suggestion ask that fails or can't be read, and keep it apart from none
- **stand-in:** find a turn's work among its own items, wherever it landed
- **stand-in:** read a turn's work at its end, on a block or past another turn, and in the wait
- **stand-in:** agents take its answer as the person's, and it judges work by the ledger
- **stand-in:** pick and explain cheap choices, and pick a model the harness runs at the effort
- **stand-in:** judge being asked by principle, and run the harness's own vendor's model
- **stand-in:** check the room inside a review's write, and count the person away only when they are
- **stand-in:** judge whether the person's words hold a wait by their intent, not a word list

## 5.75.2 (2026-12-24)

### Fixes

- **uploads:** wait for the held sync before releasing it in #2064's commit test
- **server:** report skipped cleanup for a linked claude config folder
- **server:** report incomplete child cleanup without claiming the transcript remains
- **guide:** make a write outside directly when the person asked for it
- **hosts:** bound a scan's open turn folders by a constant of its own
- **hosts:** log a host record the daemon can't read for any reason but absence
- **hosts:** keep acknowledged turns in the welcome when many folders are retained
- **server:** finish claude child cleanup after an inaccessible project

## 5.75.1 (2026-12-24)

### Fixes

- **adapters:** a Claude compaction’s ring is what it kept, and a saved window holds on resume
- **adapters:** an Antigravity step past its assumed window clears the ring
- **adapters:** a Claude child’s ring follows the model it runs, and never fills past its window

## 5.75.0 (2026-12-24)

### Features

- **children:** move a temporary agent's folder to another computer and its branch back

### Fixes

- **children:** sweep quarantines a crash left in a cache before the next fetch into it
- **children:** set a fetched bundle's ref only if nothing moved it during the checks
- **children:** delete a failed start's branch only if it wasn't there before the add
- **remote:** fail a git call whose reader throws on its last record
- **children:** take away only a branch a failed start made, never one already there
- **children:** read a tree's every name as git lists it, so a large project still moves
- **children:** take away what a moved child's failed start made
- **children:** start no housekeeping of git's own in a repository from another computer
- **children:** decide what a child gives back of a setup from Postbox's record, not its worktree
- **children:** reach a child's folder in its worktree through no link
- **children:** fetch a bundle from another computer into a quarantine, then move it in
- **children:** make and name a moved child's worktree at the root as resolved
- **children:** run no program a foreign repository's config names, nor any transport but a file
- **children:** pass the check of this computer's git only when git refuses its bundle for its checks
- **children:** match a setup's name with a letter a Mac folds to an ASCII one
- **children:** match a setup's name as a Mac reads it, in what a child here gives back or gets
- **children:** make a cache and a worktree below a root resolved once, through no link
- **children:** check out and close a worktree from a cache with no config but its own
- **children:** run one git by its full path for a bundle, and check it refuses a known-bad one
- **children:** check out a snapshot only with room for it unpacked
- **children:** pass what the other end names after the end of git's options
- **children:** open the saved rules file without following a link
- **children:** refuse a move when either end's git doesn't check what a bundle brings
- **children:** give back none of a child here's setup changes, and keep its other work
- **children:** leave out of a child here a setup's name as a file or a link too
- **children:** reserve a moved child's branch in its parent's repository as it starts
- **children:** leave out of a child here the folders its harness would load a setup from
- **children:** wait as long as a host keeps a bundle for a child's branch to come back
- **children:** refuse to move a shallow clone's folder to another computer
- **children:** name a snapshot's ref by its commit, and keep what a running child uses
- **children:** give a child here no saved rules from its parent's host
- **children:** check an incoming bundle with its repository's config alone, and protect its checkout
- **children:** hash a bundle as git writes it, never by reading it again
- **children:** give a whole history an hour, and say why git refused
- **children:** make a child's branch in its parent's repository only if none of that name is there
- **children:** let a parent's snapshot go whenever a move fails or ends without its branch
- **children:** read and write a folder's saved rules only through real folders
- **children:** name each snapshot's ref by its commit too, so two children of one name don't collide
- **children:** check every object of a bundle that comes back, whatever config says
- **children:** name a host child's folder below its repository's top without a trailing slash

## 5.74.2 (2026-12-24)

### Fixes

- **agents:** draw no drag grip on the Agents list's rows

## 5.74.1 (2026-12-24)

### Fixes

- **review:** place a review's files off the server's thread

## 5.74.0 (2026-12-24)

### Features

- **remote:** move a file to or from a host a chunk at a time

### Fixes

- **remote:** record to send on a host only a file of its own, checked before it moves in
- **remote:** begin a host's transfers one at a time, so each counts the one begun before
- **remote:** keep the link through a chunk's late answer, so no second chunk goes in beside it
- **remote:** fail a file at the third time its host loses what it held, as the design says
- **remote:** record a file to send on a host through no link
- **remote:** write a file from a host as a new file, through no link
- **remote:** count only the time a host is reachable toward a transfer's stall
- **remote:** answer a file-put outside its transfer's turn, so a dropped link holds up nothing
- **remote:** read what other files coming still have to write at each room check
- **remote:** drop the hash kept for a transfer the daemon's sweep removes
- **remote:** count the other files coming here before a file's first byte, and none past 4 GiB
- **remote:** take one transfer's puts in turn, from whichever connection
- **remote:** keep an empty file's hash on the probe that stands for its only put
- **remote:** fail a file whose host loses it a fourth time
- **remote:** count only time a host is connected against a transfer
- **remote:** move no file larger than 4 GiB, either way
- **remote:** start a transfer over after a daemon restart, rather than read what it held again
- **remote:** hash a file as it's sent and as it's received, never by reading it again
- **remote:** find a received file only by a transfer id, and record one from another disk
- **remote:** count only bytes a host never held before as a transfer moving
- **remote:** ask where a transfer stands after a silence, so one chunk at most is ever in flight
- **remote:** count what transfers under way still have to write before a host takes another
- **remote:** sweep what failed transfers leave on a host, and drop a failed send's copy
- **remote:** hold a file from a host to this computer's free space, and remove what failed
- **remote:** hash a transfer as its chunks come, never the whole file on the link's queue
- **remote:** keep a transfer's waits from letting the process exit

## 5.73.0 (2026-12-23)

### Features

- **agents:** nest agents in the list by drag and drop, and make a temporary agent a room agent

### Fixes

- **agents:** fit the drag grip in the rail's gutter, and pin Stop's ask and a drag over itself
- **agents:** draw the drag grip in the row's gutter, so its ring and name stay put
- **agents:** brief a promoted agent as a room agent, and stop nested agents only as Stop does
- **agents:** let a room's Agents section go when the person leaves the room

## 5.72.6 (2026-12-23)

### Fixes

- **kiro:** hold a run of space chunks in linear time

## 5.72.5 (2026-12-23)

### Fixes

- **review:** sync a review's texts and folders off the server's thread

## 5.72.4 (2026-12-23)

### Fixes

- **agents:** name only the agents in a topic thread now

## 5.72.3 (2026-12-23)

### Fixes

- **harness-text:** show a whole thought in the working row
- **empty-reply:** start a reply at a thought only in a turn the person asked
- **empty-reply:** show a person-asked turn's first thought as it's written
- **empty-reply:** post nothing for a turn whose only words are blank
- **empty-reply:** post nothing for a turn that only thinks

## 5.72.2 (2026-12-23)

### Fixes

- **review:** wake an author once for all the reviews stalled on it
- **review:** wake a review's author once when it stalls on them

## 5.72.1 (2026-12-23)

### Fixes

- **guide:** count a review only when it's in the conversation

## 5.72.0 (2026-12-23)

### Features

- **agents:** let each computer set how many temporary agents start at once

### Fixes

- **agents:** start waiting agents as soon as a computer's number is raised

## 5.71.3 (2026-12-22)

### Fixes

- **review:** give the way back to each reviewer whose request for changes stands
- **review:** tell the author a way to ask the person that rings them
- **review:** release a saved need on a review that no longer waits on the person
- **review:** keep the person’s request for changes on its author until the text changes

## 5.71.2 (2026-12-22)

### Fixes

- **children:** keep a child's helpers home, and each job under its own message
- **children:** let start_agent name the thread its work lives in

## 5.71.1 (2026-12-22)

### Fixes

- **review:** say only that a required reviewer left, as its notice does
- **review:** word a reviewer that left or didn’t answer truthfully in the waiting list

## 5.71.0 (2026-12-21)

### Features

- **tools:** stop a README recording that shows anything private

### Fixes

- **tools:** find the push scan through a linked hooks folder, and a computer's short name
- **hooks:** check a push with the scan beside the hook, not the pushed branch's

## 5.70.0 (2026-12-21)

### Features

- **checks:** find npm, Slack app, Google and AWS secrets, and GitHub's new app tokens
- **checks:** look for given names on a filmed page too
- **checks:** stop tokens before a push, and on a page that's filmed

### Fixes

- **checks:** fail the page check when any frame can't be read
- **checks:** tell a broken commit scan from a private string

## 5.69.10 (2026-12-21)

### Fixes

- **tools:** clean up after a README recording that fails to start

## 5.69.9 (2026-12-21)

### Fixes

- **children:** let a stopped agent leave before its inbox can wake it
- **children:** stop an agent's own turn before it waits for the agents it started

## 5.69.8 (2026-12-21)

### Fixes

- **children:** let a Stop cover only the children its agent had when it came
- **children:** call a child failed on its last turn only if the person dismissed the reply
- **children:** spare the person the alert when a closing helper's retry can't be sent
- **children:** tell a parent its child failed when its failed reply was dismissed
- **children:** close a failed temporary agent whatever still asks for it

## 5.69.7 (2026-12-21)

### Fixes

- **sessions:** pass on what a check said, not only its label
- **reviews:** tell an author once that its last reviewer left
- **sessions:** leave checks and commands out of the line for what an agent left unread
- **app:** the note before Submit names who a review still waits on
- **sessions:** pass unread messages over a starter that is leaving too
- **app:** say you’re asked last while a departed reviewer’s request is open
- **sessions:** keep a passed-on result’s paths, branch and commands as they were
- **reviews:** keep how a closed review ended when its reviewer leaves
- **reviews:** tell an author to name another reviewer only once nobody is left
- **sessions:** pass on what a removed agent never read
- **reviews:** keep a request for changes when its reviewer leaves

## 5.69.6 (2026-12-21)

### Fixes

- **app:** say a review waits on its author once its reviewer left
- **codex:** turn off codex's memory pipeline on every launch
- **review:** a review whose last required agent left goes back to its author

## 5.69.5 (2026-12-21)

### Fixes

- **codex:** word the unconfirmed-stop note so it stays true
- **remote:** keep a completed turn's unconfirmed stop across a restart
- **remote:** count a person's resent Stop only when the link took it
- **codex:** keep the stop's time on a reply whose host never confirmed it
- **remote:** send a person's unconfirmed Stop again on time after a restart
- **codex:** tell only the person's own Stop that its remote host never confirmed it
- **codex:** say on the stopped reply when a remote host never confirms the person's Stop
- **codex:** end a completed remote turn well when its host never confirms the stop
- **remote:** send a person's Stop again when its host hasn't confirmed it in time
- **codex:** end a remote turn with why when its host never confirms the stop
- **remote:** send a killed turn's stop again at each welcome

## 5.69.4 (2026-12-20)

### Fixes

- **advisor:** an advisor's codex ask offers no agent-spawning or goal tools
- **advisor:** start a codex ask's thread apart from the person's mcp servers
- **agents:** a codex child on its parent's default runs the model its parent ran
- **remote:** view_app on a host answers with the app’s check and how to read its code

## 5.69.3 (2026-12-20)

### Fixes

- **agents:** keep tool fingerprints for sessions already on this build's tools
- **agents:** name the tools that changed when a resumed agent's tools are out of date

## 5.69.2 (2026-12-20)

### Fixes

- **empty-reply:** quote a mention queued as text in its sender's notice
- **empty-reply:** tell no one when the agents an @all woke end quietly
- **empty-reply:** tell a temporary sender's parent that its mention went unanswered
- **empty-reply:** tell the agents whose mention woke a quiet turn that it ended without a reply
- **empty-reply:** end a turn an agent's mention woke quietly when it has nothing to say

## 5.69.1 (2026-12-20)

### Fixes

- **guide:** an agent alone with the person may report to an outside agent if the person asks
- **agents:** the failure text names a command without secret values
- **remote:** refuse a turn whose starting folder isn't there before runner.json
- **guide:** tell an agent alone with the person to answer them, not an agent outside
- **agents:** say the signal and the running command when a harness is killed
- **remote:** end a turn whose files or socket can't be set up with a setup error

## 5.69.0 (2026-12-20)

### Features

- **agents:** wake an agent when a pull request's checks end, at no cost

### Fixes

- **agents:** retry an unreadable checks read and stop reading once the wake fires

## 5.68.2 (2026-12-20)

### Fixes

- **perf:** name the injected stream lag in the budget report’s conditions
- **agents:** a turn Claude Code opens when a job ends owes its report too
- **agents:** queue children’s branch changes by the repository’s common git dir
- **agents:** match start_agent’s agent to handles in any case
- **agents:** name self in fewer words in start_agent’s agent field
- **turn-checks:** a step that waits on someone stays stalled and is sent as stalled
- **turn-checks:** stop asking a step that waits on someone to close as done or failed
- **agents:** an ending reaction doesn’t end a turn that began on a result before it reports
- **agents:** start_agent takes “you” as the calling agent
- **agents:** open, close and drop children’s worktrees one at a time per repository

## 5.68.1 (2026-12-19)

### Fixes

- **claude-code:** keep a user turn out of a live process a no-reply lint turn started
- **guide:** ask agents to define a label like “Step 2” in the turn that coins it
- **claude-code:** let a lint turn that asks for no reply end after any postbox tool
- **lint:** stop flagging “Step 2”, “Phase 3” and “Stage 4” as undefined terms

## 5.68.0 (2026-12-19)

### Features

- **agents:** ask another vendor’s strongest model for advice mid-turn

### Fixes

- **agents:** take the advisor's asker's vendor from its model, then its harness
- **agents:** run an advisor's ask on a host in a folder of its own, removed as it ends
- **agents:** ask Claude first, and run the advisor apart with no shell
- **agents:** keep the advisor off the asking agent's vendor, and off repeats

## 5.67.4 (2026-12-19)

### Fixes

- **remote:** say how a harness that printed nothing ended
- **remote:** keep the stderr of a turn that printed nothing

## 5.67.3 (2026-12-19)

### Fixes

- **agents:** say each agent's branch and how many wait in a batch's start answer
- **agents:** end each sentence of a batch's start answer once

## 5.67.2 (2026-12-19)

### Fixes

- **agents:** give a waiting child its task first when a mention wakes it

## 5.67.1 (2026-12-19)

### Fixes

- **agy:** track what a command leaves running in Auto too
- **agy:** in Auto agy decides every call; the hook keeps only Postbox's own files
- **agy:** let agy's own auto mode decide in Auto, not a Postbox policy

## 5.67.0 (2026-12-19)

### Features

- **agents:** cap temporary agents at work at once on one computer at 4

### Fixes

- **agents:** let Postbox's helper and a mentioned child start past the cap

## 5.66.1 (2026-12-19)

### Fixes

- **agents:** keep the tools note until a turn reaches the agent, and word it per backend
- **agents:** tell a resumed agent which of Postbox's tools changed

## 5.66.0 (2026-12-19)

### Features

- **agents:** start a temporary copy of a room agent with its instructions
- **agents:** start several temporary agents in one call, with one result
- **review:** a send that stopped partway goes on by itself when the review is opened again
- **review:** a send that stops partway reaches its agents as it stands after 10 minutes
- **review:** a review holds any number of threads and comments
- **review:** a long send goes in parts of 200 and wakes its agents once, at the last
- **review:** an app review numbers a new region past every one it had, loaded or not
- **review:** read a long review a page at a time, on the page and in read_message
- **rooms:** wake the agent whose progress block a stalled room left open
- **rooms:** show what a room's work waits on beside its title

### Fixes

- **review:** a stopped send's stall wake is keyed to its review's newest part, so it wakes once
- **review:** a stall wake that comes early waits for the stall, not drops it
- **rooms:** persist stallWakeStamp in store and ignore stopped turns in Stop hold
- **quota:** drop a mark that doesn't hold after a move on the same account
- **quota:** read no account without a salt, and test the salt per run
- **quota:** a mark holds only for the place that made it, or every place from here
- **agents:** narrow every grant of a copy, and keep it once its agent is gone
- **agents:** say in start_agent's description that several parts go as tasks
- **agents:** keep a batch's ended results through a stop, numbered by task
- **quota:** let a host's refusal mark only that host's agents
- **quota:** key account fingerprints by a salt made for each run
- **rooms:** keep .title shrinkable at 375 px while .room-line shortens first
- **agents:** tell a temporary agent its parent's later word needs no @ either
- **guide:** wait for checks a minute first, and print only at the end
- **quota:** share one quota bar between places on the same account
- **rooms:** drop MAX_STALL_AGE limit and rely on watchStalls start time
- **rooms:** cache child-thread lookup in roomLineOf
- **rooms:** read open progress blocks from the mark index and group threads once
- **rooms:** respect the person's Stop and skip old rooms on stall wakes
- **rooms:** keep Manage room button and title steady beside the room line
- **review:** a part refused as sent before with other comments sends what's left as a new send
- **review:** comments written since a send stopped go in its parts left, so it wakes once
- **review:** a turn gives review comments up to a budget of characters, later parts on one line
- **review:** a part numbered as one the review has, with other comments, is refused
- **review:** a send that goes on numbers its parts from those that landed, with its own comments
- **uat:** count only a PNG under shots/ as a screenshot cite
- **uat:** take no folder or bare punctuation as a cite, and read all of a line’s escapes
- **gate:** one heavy suite and two browser workers on a person's computer
- **agents:** tell a temporary agent its result reaches its parent unaddressed
- **guide:** wait for a pull request's checks with one watched command, not wakes
- **agy:** stop antigravity's AGENTS.md walk at a clone's data folder
- **uat:** take a cite whatever the length of its quote
- **uat:** record a verifier’s verdict only when it cites the run’s records
- **uat:** judge a host turn’s output style, tools and /mcp posts from its stream
- **review:** a send let go tells its agent the rest may still come on its own
- **review:** the runtime arms a waiting part's 10-minute wake as it starts, and a test holds it
- **review:** a part of a send the review already has is taken once and adds nothing
- **review:** a send goes on only while the draft holds some of it, at the verdict chosen now
- **review:** the item's first page is read from the draft's newest ends, not sorted from all of it
- **review:** a thread leaving its list takes its place in the key order with it
- **review:** a list's key order is made again as threads leave it, not only as they join
- **review:** a page of a thread deleted since says it was deleted
- **review:** a draft offers no empty page for a revision whose only finished threads are deleted
- **review:** a button that shows the next 50 says so, and how many are left
- **review:** a thread's place on the text now counts only when it's as new as the page
- **review:** a thread that's needed again, as at a later revision, is asked for again
- **review:** a draft page asked for before the page lost track never marks the draft whole
- **review:** an app review's change reads the regions still marked, not every thread
- **review:** a page looks at its own threads from the newest end, not at its whole list
- **review:** a re-review gives its reviewer the newest 50 of its threads, and how to read the rest
- **review:** a part of a send that isn't all in is never announced as a message that waits
- **review:** the person's correction mid-send lets none of the send go early
- **review:** an author's update, outcome or withdrawal gives no part of a send that isn't all in
- **review:** an event of a long review stops carrying an id for every comment people started
- **rooms:** count side and topic threads' progress in the room line and the stall wake
- **rooms:** repaint the rail rows each minute, as a room turns stalled with time alone

## 5.65.0 (2026-12-19)

### Features

- **review:** a picture that takes too long to draw holds the page once
- **work:** flag commits only on this computer for over a day, and mark a branch's head

### Fixes

- **review:** keep a picture shown at its deadline out of a suspect's frame
- **review:** draw a suspect in a frame of no other picture's
- **review:** show any held picture 2 s after it was first in view
- **review:** show a picture only once it really loaded, so a broken one is never noted
- **review:** find the slow picture among those drawn in one slow frame
- **review:** time a picture again once it's seen, when its page was hidden as it drew
- **review:** show a held picture once it's loaded, whatever its natural size
- **review:** guard an image block's SVG as Markdown's are
- **review:** time a picture drawn again or drawn anyway from the frame that draws it
- **review:** don't hold against a picture the time its page was hidden
- **review:** time a picture from the frame that draws it, and note it once it's loaded
- **work:** say "Push state unknown" for a commit git has not answered about
- **codex:** stop remote turns during startup
- **work:** say "Push state unknown" where git can't read a commit's folder
- **work:** mark heads from the whole ledger, and treat an unreadable folder's push state as unknown
- **work:** say what the ledger knows: newest recorded commit, unpushed and over a day old
- **work:** keep a host commit's row as it was when marking branch heads

## 5.64.2 (2026-12-18)

### Fixes

- **tools:** trim two tool descriptions to give the tool list room

## 5.64.1 (2026-12-18)

### Fixes

- **review:** an app review's hint keeps its line, so the app's late answer moves nothing
- **agents:** count a busy agent’s own helper started as it reads the note
- **agents:** wake an agent that left work said to be under way with nothing on it
- **agents:** tell an agent that started no helper after the note so
- **agents:** a busy agent's helper says it can't act on a request for it
- **agents:** show Postbox as the one answering for a busy agent

## 5.64.0 (2026-12-18)

### Features

- **agents:** answer for a busy agent that goes on working after the note

### Fixes

- **agents:** read a temporary agent's small model from its harness's list
- **antigravity:** run agy's code and web tools in Auto by the agent's own tools
- **antigravity:** count a notes folder only as itself under the real brain folder
- **antigravity:** count a notes folder only where it really is in agy’s brain

## 5.63.1 (2026-12-18)

### Fixes

- **antigravity:** let an agent edit its own notes in agy’s brain folder

## 5.63.0 (2026-12-17)

### Features

- **agents:** delete a temporary agent’s transcript as it leaves

### Fixes

- **agents:** name the files a temporary agent left to whoever it answered
- **agents:** keep the files a temporary agent wrote in its harness’s folder

## 5.62.0 (2026-12-17)

### Features

- **server:** log event-loop stalls, slow requests and late live events

### Fixes

- **server:** record a stall that starts right after a check

## 5.61.0 (2026-12-17)

### Features

- **antigravity:** find, show and end what a command leaves running

## 5.60.0 (2026-12-17)

### Features

- **agents:** hand a message that waits to a temporary agent, which answers for you
- **agents:** give the reviews of a block that wait in one turn, and list what else waits

### Fixes

- **agents:** say who still waits when a message handed over wasn’t answered
- **agents:** keep joined reviews within a turn’s size, and unread words out of thread names

## 5.59.1 (2026-12-17)

### Fixes

- **app:** keep the harness’s mark in the middle of its ring, and a child’s name on one line
- **remote:** remove the folder an Antigravity agent started in on a host

## 5.59.0 (2026-12-17)

### Features

- **agents:** tell an agent busy for two minutes that someone waits for it

## 5.58.0 (2026-12-17)

### Features

- **agents:** a start names the helpers an agent already has at work

## 5.57.1 (2026-12-17)

### Fixes

- **claude:** name a refusal that ends in an API error
- **turn:** identify model-side stops

## 5.57.0 (2026-12-17)

### Features

- **tools:** add --window off option to key-frame benchmark

## 5.56.1 (2026-12-17)

### Fixes

- **tests:** synchronize model-try timeout on CLI launch
- **tests:** stabilize model-try timeout and isolate uat-github-guard personEnv

## 5.56.0 (2026-12-17)

### Features

- **agents:** steer long work to a temporary agent rather than a subagent

## 5.55.1 (2026-12-17)

### Fixes

- **codex:** wait two hours for a helper’s command, also on a host that says nothing
- **codex:** a temporary agent stays until the command it started has ended

## 5.55.0 (2026-12-17)

### Features

- **agents:** an agent hears a quota is nearly used up before it starts another

### Fixes

- **app:** a child’s row shows its whole model
- **agents:** a child that’s ended always leaves its room
- **agents:** refuse a harness under another name, or an option of the wrong type
- **app:** keep the sidebar and the open thread as agents come and go
- **app:** a temporary agent has the settings and Remove that any agent has
- **agents:** start a child in a folder that holds another repository
- **agents:** the guide says start_agent takes any harness
- **agents:** refuse a model its harness doesn’t have, and say what a child runs on

## 5.54.2 (2026-12-17)

### Fixes

- **antigravity:** tell an agent once when git names Postbox’s temporary folder
- **antigravity:** send changed uncommitted-work refusals during wakes
- **antigravity:** report each uncommitted-work refusal once and mark it postbox
- **antigravity:** guard batched uncommitted-work wakes from looping
- **antigravity:** report uncommitted worktree changes to person and agent
- **adapters:** keep recording settings out of agent commands

## 5.54.1 (2026-12-17)

### Fixes

- **app:** keep older version draft during checks

## 5.54.0 (2026-12-17)

### Features

- **quota:** what a quota cut off goes again by itself when it’s back

### Fixes

- **quota:** give an agent all a quota cut off at once, so a later message can call off another

## 5.53.0 (2026-12-17)

### Features

- **agents:** an agent on a host starts a temporary one there

### Fixes

- **agents:** use a host’s paths only on that host, and check its answer
- **hosts:** name a temporary agent’s branch when its folder was closed but the answer was lost

## 5.52.1 (2026-12-17)

### Fixes

- **adapters:** a model’s context window comes from its harness, else its family, never its version
- **view:** don’t observe the page’s box, which follow() resizes itself

## 5.52.0 (2026-12-17)

### Features

- **agents:** an agent gives a long command to a temporary one, and stays free

### Fixes

- **agents:** keep the small model to work that needs no thinking
- **agents:** keep a file a temporary Antigravity agent leaves where it started

## 5.51.0 (2026-12-17)

### Features

- **agents:** an agent on any harness can start a temporary one, on any harness

### Fixes

- **agents:** say what start_agent does in fewer words
- **agents:** an @ before its parent’s name in a temporary agent’s words wakes it
- **antigravity:** leave a temporary agent’s work for Postbox to commit as it leaves
- **kiro:** start on Kiro’s own model until it has listed any

## 5.50.0 (2026-12-17)

### Features

- **agents:** ask an agent that reacts to another whether it means to wake it
- **agents:** a mock agent’s row reads as the others do
- **agents:** a temporary agent works in the thread of the message it was started from

### Fixes

- **agents:** say a temporary agent’s task once in its thread
- **agents:** put an edit made in the second of a commit in a temporary agent’s copy
- **agents:** name a child’s thread after its parent’s words, stored or not

## 5.49.0 (2026-12-16)

### Features

- **agents:** an agent can end its turn on a reaction, with no reply

### Fixes

- **agents:** only what is said after the last step counts as a turn’s report
- **agents:** a turn that hasn’t reported its work isn’t ended by a reaction

## 5.48.1 (2026-12-16)

### Fixes

- **claude:** look for a waiting message once a turn, not at each call a subagent makes

## 5.48.0 (2026-12-16)

### Features

- **agents:** show the model an agent is set to in its row, not its state
- **agents:** one-line agent rows, with each harness’s mark in its ring
- **children:** an agent can start a temporary agent for one task
- **children:** a worktree from a snapshot of its parent’s folder

### Fixes

- **agents:** a permission taken away leaves every child to go on with its task
- **agents:** a temporary agent leaves once its task is done, and its parent hears once
- **permissions:** don’t say “a subagent” twice on a card whose subagent has no name
- **agents:** Stop ends a child that waits, and an idle agent’s children
- **agents:** a mock agent has no model to differ
- **agents:** ask about children’s running work when their parent loses a rule or folder
- **agents:** read only what came since a child did to see what it waits for
- **agents:** keep the loop guard’s count while a temporary agent is in the room
- **agents:** center Codex’s mark, and say whose the harness marks are
- **agents:** a temporary agent isn’t done while an answer is still to come

## 5.47.1 (2026-12-16)

### Fixes

- **types:** type block and work item readers
- **types:** check client and type stored transcript data

## 5.47.0 (2026-12-16)

### Features

- **claude:** free an agent that only waits for its subagent when a message comes

### Fixes

- **claude:** ask the person when a background subagent needs permission
- **hosts:** let a background subagent on a host work past 10 quiet minutes
- **claude:** tell an agent when Claude Code ends with its background work
- **claude:** don’t end a background subagent that’s still at work

## 5.46.2 (2026-12-16)

### Fixes

- **ledger:** use for-each-ref instead of branch in snapshot
- **ledger:** snapshot git in one branch call and skip filter config on ref reads

## 5.46.1 (2026-12-16)

### Fixes

- **sheets:** say what an unticked tool does on Antigravity
- **remote:** mark a host's Antigravity turn as out of quota
- **deps:** update semver to 7.8.6
- **adapters:** hold Shell and publishing off in Antigravity's Run everything
- **adapters:** let an Antigravity command name the agent's own notes
- **adapters:** let Antigravity's turn-only tools run without a card

## 5.46.0 (2026-12-16)

### Features

- **claude-code:** a new agent leaves out claude.ai's plugins and connectors
- **remote:** run Antigravity agents on a remote host

### Fixes

- **reviews:** a host's agent is woken to say who approves its review
- **agents:** a message is marked answered only on proof that its agents answered it
- **agents:** every turn carries what the person has said, in order, with what was answered
- **reviews:** an agent says who approves a review the person didn't ask for
- **adapters:** ask about an Antigravity command longer than its stream shows
- **deps:** override tar to 8.1.9 and bump aws-cdk-lib to 2.279.0
- **mcp:** update_block points to the guide for a block's fields, not to show_block
- **mcp:** update_block no longer repeats every block's schema
- **remote:** allow the relayed close reason in the daemon's connection type
- **remote:** keep a turn's calls and prompts for its own postbox after a takeover

## 5.45.0 (2026-12-16)

### Features

- **app:** time slow keys in the lag log where the browser has no Event Timing
- **hosts:** an agent on a host is free while its background job runs
- **hosts:** a host keeps a turn’s background jobs past its reply

### Fixes

- **claude-code:** one-off calls refuse other sessions' messages
- **adapters:** keep a slash command bare after a role or instructions change
- **claude-code:** an agent that may not publish can't write to a claude.ai project or design
- **quota:** a used-up window that gives no reset time still counts
- **guide:** set work aside with a WIP commit, and no second way
- **quota:** a refusal with no time waits for the reset its harness just reported
- **adapters:** deliver changed persona instructions on resume
- **hosts:** let a turn’s CLI write its reply down before it’s ended
- **agents:** an agent is told which teammates can't work now, and why
- **antigravity:** an agent out of quota waits for its reset, not for the person
- **guide:** tell only an agent whose project is in a git repository about the shared stash
- **guide:** move the stash line to the facts of an agent with a shell and company
- **guide:** tell agents worktrees share one git stash
- **hosts:** close the gap between a kept job’s answer and its turn’s end
- **hosts:** keep a job’s end, its agent’s turn and Stop right when they meet
- **work:** refresh full-screen Work by the span the person loaded
- **work:** let a full page window take new rows rather than swap them in
- **work:** keep the rows the person loaded across a live refresh
- **work:** page full-screen history by list

## 5.44.1 (2026-12-16)

### Fixes

- **adapters:** hold only the tools the hook decides by name to agy's spelling
- **adapters:** refuse an Antigravity call whose parameters aren't clear
- **uat:** a sandboxed CLI's last output always reaches Postbox
- **adapters:** judge the folder an Antigravity command runs in
- **adapters:** read Antigravity's relative paths from the agent's folder
- **adapters:** start over when agy says a conversation is gone
- **uat:** live checks stopped while starting leave nothing behind
- **uat:** two checks no longer report what Postbox does on purpose
- **uat:** tests an agent runs in a room don't record among the run's streams
- **uat:** a sandboxed CLI writes to pipes of its own, so Codex's turn can't hang

## 5.44.0 (2026-12-15)

### Features

- **uat:** check each function on Claude Code, Codex and Antigravity with real agents

### Fixes

- **uat:** stopping the live harness checks stops their agents

## 5.43.2 (2026-12-15)

### Fixes

- **review:** a comment shows beside its own bullet, not at the end of the list

## 5.43.1 (2026-12-15)

### Fixes

- **guide:** say a result that comes after the turn reaches a teammate only by name
- **guide:** tell agents whose background work wakes them not to wait for it

## 5.43.0 (2026-12-15)

### Features

- **agents:** an agent can correct a message it sent

### Fixes

- **antigravity:** look at only what a subagent's log gained
- **codex:** a picture the person attached is in front of the model
- **agents:** agents know they can correct a message, and which are theirs
- **agents:** an edit keeps the original, tells each reader once, and reaches a thread’s readers
- **antigravity:** show an agent’s subagents, and don’t tell it they’re off
- **codex:** a subagent’s end doesn’t end its agent’s turn
- **rings:** a subagent’s ring follows its tokens

## 5.42.2 (2026-12-15)

### Fixes

- **kit:** an app that hides its page until its graph is drawn still gets it
- **kit:** a graph drawn before its app is laid out places its labels apart

## 5.42.1 (2026-12-15)

### Fixes

- **review:** an app that follows its window is never drawn past the cap as it loads
- **review:** a mark on a scrolled app names what’s under it
- **review:** an app that follows its window stays put as its own content grows
- **review:** an app that follows its window no longer grows without end

## 5.42.0 (2026-12-15)

### Features

- **blobs:** delete a deleted conversation’s files when nothing else names them
- **worktrees:** remove a deleted agent’s or project’s worktree when nothing in it would be lost

### Fixes

- **disk:** a review’s damaged comments, texts and copies stop the pass
- **disk:** a folder in use counts however its case is typed
- **disk:** a folder given behind a commit under way counts as in use
- **disk:** keep a worktree in use or with refs of its own, and what a damaged file names

## 5.41.1 (2026-12-14)

### Fixes

- **kit:** an app off screen gets its own height after a reload

## 5.41.0 (2026-12-14)

### Features

- **models:** “Try it” beside the Model field finds out whether a model runs

### Fixes

- **models:** a try’s result follows the help, and a fresh failure gives its reason alone
- **models:** a model’s “when” is its last answer’s, not its first since a failure

## 5.40.2 (2026-12-14)

### Fixes

- **remote:** a Resume used on this computer is used up
- **remote:** a turn lost with its link, then gone from its host, leaves one card
- **remote:** a resumed turn lets go of its Interrupted card and keeps its question
- **needs:** a need never names a reply its replay replaced

## 5.40.1 (2026-12-14)

### Fixes

- **needs:** the next start repairs a need left on a replaced reply
- **remote:** a replayed turn keeps the question it asked as the need
- **remote:** a replayed host turn’s need leaves the reply it replaced

## 5.40.0 (2026-12-14)

### Features

- **review:** a review’s comments are in a file of their own

### Fixes

- **review:** a review with one comment says so in the singular
- **review:** an unread notice is past once its comment has finished, named or not
- **review:** a comment that isn’t here yet says so, and what a damaged file lost is told
- **review:** a call that waited for another isn’t made once its turn was stopped
- **review:** one person’s approval leaves another’s comment that was opened again
- **review:** a first change that’s a revision is in the journal, whatever has finished
- **store:** a folder that can’t say it holds a newer format isn’t opened

## 5.39.0 (2026-12-14)

### Features

- **review:** what a person reads in a review stays where it is while agents work on it

### Fixes

- **review:** with the mouse on a diagram, a wheel turn as the review is drawn anew keeps the place
- **review:** in a line a revision changed, what's read goes by the line's start
- **review:** after a comment box closes at the end, what's read there stays
- **review:** once the person sends what they typed, the view follows again
- **review:** what's read near an end of a long review is held
- **review:** a field that opens below the window is scrolled clear of the message box too
- **review:** a field opened or typed in at the end of the conversation stays in sight
- **review:** full screen, a field opens clear of the header and the controls
- **review:** what a jump went to holds the view only while it's in sight
- **review:** the last thing a person did says where they read, the mouse or a key

## 5.38.0 (2026-12-14)

### Features

- **review:** a review takes an SVG and an AVIF

### Fixes

- **review:** an SVG that repeats itself past a limit is skipped

## 5.37.1 (2026-12-14)

### Fixes

- **store:** an agent hears its change went through only once it’s on disk

## 5.37.0 (2026-12-14)

### Features

- **uploads:** send a message while its files still upload

### Fixes

- **uploads:** an agent never starts before its file can be read, and no wait outlasts its reason

## 5.36.1 (2026-12-14)

### Fixes

- **uat:** a room on this repository opens only what the CLIs it runs on must write

## 5.36.0 (2026-12-14)

### Features

- **uat:** a room whose team takes an issue of ours from the backlog

### Fixes

- **uat:** a room on this repository opens what its agents need, and nothing else
- **turns:** a Stop keeps the person’s message waiting behind the turn it stops
- **uat:** a room on this repository can run all of its tests
- **uat:** the sandbox lets Postbox’s own tests use their sockets, and its lints compare with main

## 5.35.0 (2026-12-14)

### Features

- **review:** an author’s update sends only what changes in its comments

### Fixes

- **review:** another’s exact words in an unnamed copy are theirs, the last ones too
- **review:** a short update says the app has changed only where its review isn’t on that code
- **review:** words with no name that may be another’s aren’t added as the author’s
- **review:** files sent with changes to comments alone are refused
- **review:** a region goes when its review stops being of an app
- **review:** what an author sends is read as it’s meant in four more cases
- **review:** a reviewer that said “not yet” is asked again when it’s answered
- **review:** an update that changes nothing keeps the person’s old comments
- **review:** a comment opened again after its review changed format is drawn, above the draft
- **review:** an app’s review with a marked region can become a text
- **guide:** a review requires the person who asked to approve it, not whoever asked for the draft

## 5.34.0 (2026-12-14)

### Features

- **hosts:** a host’s settings say which CLIs its login shell found, and why one wasn’t read

### Fixes

- **hosts:** a login shell that couldn’t start reads as a sentence

## 5.33.1 (2026-12-14)

### Fixes

- **reviews:** an app’s new code looks for its reviews in its own conversation alone
- **reviews:** new code of an app under review is the review’s next revision at once

## 5.33.0 (2026-12-14)

### Features

- **uat:** reports give usage in tokens, not dollars

## 5.32.0 (2026-12-14)

### Features

- **agents:** a turn a teammate started carries what the person asked for

### Fixes

- **agents:** a turn carries its agent’s request and its teammate’s, never another’s as everyone’s
- **agents:** in a topic thread, what the person asked there is what its turns carry
- **agents:** a turn the person’s “carry on” starts carries what they asked for too
- **agents:** an agent in a room does the next step rather than end its turn on saying it
- **agents:** a team settles sign-offs itself, and solves a cause outside the room

## 5.31.0 (2026-12-14)

### Features

- **page:** a review says where it stands, and whom it waits on
- **reviews:** a review names who must approve it, and waits on them in turn

### Fixes

- **reviews:** an accepted review stays accepted when its only reviewer is removed
- **remote:** a host turn that goes on after a restart settles what it took
- **reviews:** an author is woken for what’s still true, and a turn’s end reads only open asks
- **delivery:** once its quota is back, an agent starts whatever waited for it
- **page:** a review’s controls stay in one row, whatever the fonts
- **page:** a review’s header keeps its buttons together beside Dismiss
- **reviews:** an agent’s failure, a host’s stop and a late name in a review’s turns

## 5.30.0 (2026-12-13)

### Features

- **blocks:** Dismiss is in a block’s header, away from its answer
- **review:** a video plays in a review, and goes on as it's drawn again
- **review:** an update's files are put in place as it's written
- **review:** a review takes a video, and a file of up to 100 MiB
- **review:** tell a video from a picture by its bytes

### Fixes

- **blocks:** going to a question lands on its answer, never on Dismiss
- **review:** an older revision shows the pictures and videos it had then
- **server:** quitting doesn't wait for an answer nobody reads

## 5.29.0 (2026-12-13)

### Features

- **review:** the controls say what waits on the person, and go to it
- **review:** the person’s Approve resolves their addressed comments
- **review:** only changed content asks about a review again

### Fixes

- **review:** the menu of comments is named for what it lists
- **review:** an author that sends its settled comment open is told only a reply opens it
- **review:** a comment a reviewer opened again stays open through an update from an older copy
- **review:** a settled comment is opened again by Reopen or a reply alone
- **review:** math and diagrams are drawn in an app review’s comments
- **review:** a press on a comment counts though an update lands before it ends
- **review:** a thread that grew while closed opens folded as it is now
- **review:** a dismissal says which version of the app was on screen
- **remote:** an agent on a host hears that its update asked no one

## 5.28.0 (2026-12-13)

### Features

- **page:** the page loads itself again when Postbox’s build changes
- **review:** a revised review opens in Preview, as its first draft does

### Fixes

- **page:** a page doesn’t load itself over work the browser or the server didn’t keep
- **page:** a page whose sign-in ran out asks for the new build once a minute, not each second
- **blocks:** an answer that’s already a message isn’t told again at the next start
- **page:** a restart leaves someone reading far from the end where they were
- **blocks:** an answer to a question isn't lost when Postbox is killed before its call takes it
- **review:** a picture pressed in Preview isn't stored as choosing Lines

## 5.27.1 (2026-12-13)

### Fixes

- **tests:** run the random review rooms before node:test hooks promises
- **delete:** a delete whose review files can't be set aside is refused before anything changes
- **store:** a message and the entry that wakes its reader are written together
- **review:** a damaged revision line is read again, and no comment without a line or an id is lost

## 5.27.0 (2026-12-13)

### Features

- **composer:** offer @all, and say whom it wakes and went to
- **mentions:** @all wakes every agent in the room
- **review:** a review’s controls work only when a press would change something

### Fixes

- **mentions:** keep the @all line apart from the person’s words
- **personas:** an agent stored with no handle stops no message
- **uat:** the room checks read @all as the agents it went to
- **review:** a reviewer asks for changes without words while its comment is open
- **review:** a refused send says why though the review was drawn again meanwhile
- **review:** the verdict shown as chosen is the one Submit sends
- **review:** a review whose agent was removed takes no comment or verdict
- **review:** Dismiss leaves the person’s unsent comments in the draft
- **review:** words typed in a comment box aren’t lost as a box is opened
- **review:** a comment named in both resolve and reopen is refused
- **review:** a send that changes nothing is refused, and a comment keeps the verdict

## 5.26.0 (2026-12-13)

### Features

- **review:** threads on one line of the draft sit together, as one list
- **review:** words selected in a comment stay selected as another arrives
- **review:** a comment thread is one line until it's opened

### Fixes

- **review:** a thread's line fits a narrow panel with wider fonts too
- **review:** a review drawn for the first time asks for no selection
- **review:** a comment that's only code has its first line as its first words
- **review:** a thread opened by its line is drawn whole, stays under the pointer, and stays open
- **review:** one line, not two, above an opened thread's buttons, box or draft

## 5.25.0 (2026-12-12)

### Features

- **review:** a review's comments can be kept in one append-only file, unused yet

### Fixes

- **review:** a line's check starts from its offset
- **review:** a page checks its cursor, and finds a thread past the draft's end on its last line
- **review:** a thread reopened twice is never on another line with no sign
- **review:** a journal says what was written where, and no accepted change is lost after a failure

## 5.24.0 (2026-12-12)

### Features

- **review:** a reviewer re-reviews when its threads are addressed
- **review:** the person replies, resolves and keeps commenting after a verdict

### Fixes

- **view:** a message that gets much shorter at the end of a conversation stays in sight
- **review:** a reviewer that answers “not yet” in its thread is asked again
- **review:** review_block's resolve and reopen say they hold strings
- **review:** a reload keeps a draft in words already sent
- **review:** an answer in a turn that hasn't started is unread
- **review:** a Dismiss waits through a Stop, as the send before it does
- **review:** a resolve the author hasn't heard stands while its turn waits to start
- **review:** the answer stands apart from what was said of the draft
- **review:** going back to a comment in the draft jumps as every jump does
- **review:** an agent stopped before it heard a review tells whoever sent it
- **review:** an author's reply reopens a resolved thread, and nothing but a reply does
- **review:** the person replies in an outdated thread, which opens it again
- **review:** a thread resolved off the draft is tagged Resolved, and counts so
- **review:** an approving reviewer is told its review went, not "Added 0 comments"
- **review:** the bar counts each thread once, an approval alone has no "0 comments", and focus stays
- **review:** the author's reply reopens an outdated thread, and addressed always waits on someone
- **review:** focus on an addressed thread's Reopen stays there as the review is drawn again
- **review:** reviews and re-reviews count in the chain, so the cycle stops at its cap
- **review:** no turn for a re-review or a review with nothing in it
- **review:** a re-review lists the threads that went outdated, and a reply reopens one
- **demo:** a showcase replay ends with critic's threads addressed
- **review:** addressing a reviewer's thread asks it to re-review, revised or not
- **review:** a re-review turn never marks the person's answer read, and wakes only for news
- **review:** Reopen stands beside Resolve's place, so a second click there undoes nothing
- **review:** an unread status of the person's is past once anything changes the thread after it
- **review:** a reload keeps what a send hasn't delivered, and a new revision starts at Comment
- **review:** a double click or Enter held down on Resolve resolves once
- **review:** nothing the person does in a review is lost or undone unseen
- **review:** the note over a reply whose thread's text is gone names its revision, clear of the edge
- **review:** a kept draft goes only when it is the comment that was sent
- **review:** a reply reopens only a resolved thread that is still on the draft
- **review:** the person's reply in a resolved thread reopens it
- **review:** the person's resolve rides the author's next turn, whatever starts it
- **review:** Dismiss after a verdict, a resolve that wakes no one, and sends judged whole
- **review:** an app review left open after its verdict costs no pointer looks off screen
- **review:** sends after a verdict: no double send, no hidden replies, no silent refusals

## 5.23.0 (2026-12-12)

### Features

- **review:** a menu opens any revision, and the block ends at its controls
- **review:** a thread’s line in the conversation says a review there is open
- **pane:** the right pane starts at a third of the window
- **review:** outdated threads are listed under the review bar until the comment log

### Fixes

- **review:** an older revision answers its view buttons, and a late one takes over nothing
- **blocks:** a choice, form or confirm says it changed in its header, not under its buttons
- **review:** a thread opens at the top of a review whose diagram draws late
- **pane:** resizing the window keeps what the person reads or types in place
- **review:** Changes jumps to its first change as every jump does
- **review:** an older revision tags a comment as its menu counts it
- **review:** an app review draws only the comments still on it, and revision 1 says when it was
- **review:** a topic thread opens at its newest review’s top, closed or not
- **review:** a correction being typed stays open when a revision takes its comment's text
- **review:** a repeated quote is searched for only near its line, in milliseconds
- **review:** an author's reworded thread stays on its text, as Postbox alone places threads
- **review:** a quote stays in its own row when a word of the row goes to another
- **review:** an author's own thread stays on its text when an old copy of it is sent
- **review:** the focus ring on an outdated entry stays clear of the list's heading
- **review:** an author's own thread never lands on other text, nor does a change of format move one
- **review:** a repeated quote stays on its own line where neighbors all change
- **review:** a revision's notice comes before the outdated list, whose entries stand apart
- **review:** an agent reads the line its outdated comment was on, when lines above it were cut
- **review:** only Postbox writes an outdated thread's record, and no update changes one
- **review:** a long line wraps inside an outdated thread's excerpt
- **review:** sent comments and drafts follow a revision by one rule, over the diff the page draws
- **review:** an outdated thread's tag reads Outdated, and its quote is cut at a whole character
- **review:** a correction on an outdated thread names the revision its place is on
- **review:** show_block refuses a thread marked outdated without Postbox's record
- **review:** a line comment follows the diff the page draws, and a moved block holds a unique line
- **review:** a line comment follows only the line the diff keeps, never its text alone
- **review:** an agent sending back an outdated thread as it read it has its update applied
- **review:** the advertised review schema leaves out what only Postbox writes
- **review:** a reviewer's thread the author sends back as its text goes stays outdated
- **review:** a sent thread whose text is gone is outdated, not moved onto other text

## 5.22.1 (2026-12-12)

### Fixes

- **diagrams:** a diagram draws only once its frame is laid out

## 5.22.0 (2026-12-12)

### Features

- **review:** keep each revision's text, and file its threads under it
- **review:** a thread's review files have a folder that goes when it does
- **review:** a file a review can't take is skipped, and the rest show

### Fixes

- **review:** a kept revision says when it came, and forgets threads its author drops
- **review:** a deleted conversation's review files are cleaned up each on its own

## 5.21.5 (2026-12-12)

### Fixes

- **review:** closing a full-screen review that moved leaves it where it was
- **review:** a full-screen review takes an update in its box, with none of the scroll lost
- **review:** a full-screen review that waits, moves or loses its end keeps the person's place
- **conversation:** an unchanged diagram stays drawn when its item is drawn again
- **review:** a full-screen review fades in only as it opens
- **review:** the place holds through any scroll, and goes with a review that moves
- **conversation:** an update that redraws or moves an item keeps the person's scroll
- **conversation:** focus a redraw gives back doesn't scroll the view
- **review:** a wheel turn no longer cancels putting the place back after an agent's update

## 5.21.4 (2026-12-12)

### Fixes

- **review:** an image's size is read from every header a browser sizes it by

## 5.21.3 (2026-12-12)

### Fixes

- **composer:** an earlier version's unsent messages keep their order, and go with the storage full
- **composer:** a page closed in the middle of a send loses no message
- **composer:** Send now keeps the keyboard's focus when its line redraws
- **composer:** Send now works while a try is on its way

## 5.21.2 (2026-12-12)

### Fixes

- **tools:** shoot-uat imports uploadFile from its own module
- **tools:** shoot-uat waits for what it shoots to finish drawing

## 5.21.1 (2026-12-12)

### Fixes

- **review:** an app review from before its code was recorded asks again on its first update
- **review:** an app review's answer is measured against the version its page showed
- **review:** an answer or a review_block keeps the author's held in-place write
- **review:** an app review's new app version is its next revision; replies name what was written
- **review:** only a review's content, files or app make its revision, said one way
- **review:** an author's reply, resolve or reopen is not a revision

## 5.21.0 (2026-12-12)

### Features

- **diagrams:** draw Mermaid diagrams in Postbox’s look

### Fixes

- **diagrams:** every edge label on the diagram’s background, and spec checks it
- **diagrams:** each flowchart shape keeps its own corners
- **diagrams:** groups without a fill, and a spec that checks every rule

## 5.20.5 (2026-12-11)

### Fixes

- **blocks:** a table's, a card's or a code block's control keeps focus
- **blocks:** an asking block's control keeps focus when its label changes
- **blocks:** find the block focus is in from focus, not a page search
- **blocks:** a choice's option keeps focus when its agent adds one above it
- **blocks:** an agent's update keeps focus on every asking block

## 5.20.4 (2026-12-11)

### Fixes

- **ci:** disable the runner image's microsoft apt source before apt updates

## 5.20.3 (2026-12-11)

### Fixes

- **review:** know a diff by its commit line, and svn's by its ==== line
- **review:** refuse a review only when its content is a diff, in one check
- **review:** refuse a diff given as a review's content, and say what to send
- **review:** give a row's and item's gutter number a line's right edge
- **review:** focus kept on a line’s button follows its line, and a renamed choice keeps it
- **review:** focus goes back to a review’s control in the next frame
- **review:** a full-screen review keeps the paragraph at the top of its view across a revision
- **review:** an open box whose quote a revision deletes says its text changed
- **review:** a repaint for agents’ work keeps focus on the review’s own controls
- **review:** the gutter fits 4-digit line numbers, on lines and on list and table rows
- **review:** a topic thread opens at the top of the review waiting on you
- **review:** the diff’s + and − leave a 3-digit line number whole in Lines
- **review:** the person’s draft comment renders its Markdown
- **review:** agents’ comments leave the person’s open comment box in place
- **review:** a revision keeps the person’s view and the paragraph they read
- **review:** a revision keeps the person’s open comment box on a selection

## 5.20.2 (2026-12-11)

### Fixes

- **app:** a topic thread's full screen gives its review the window's width
- **app:** an image in a review's Lines view fits the review

## 5.20.1 (2026-12-11)

### Fixes

- **work:** summarize's lasting and tried turns from a plain loop
- **remote:** read the sessions that decide a host's writes as written
- **uat:** read a view sample again when its pair disagrees, up to four pairs
- **work:** place single Retry notice on newest listed turn and restore summarize() speed
- **work:** drop in-flight pane reads canceled when the Work pane closes
- **work:** hide Retry notice during automatic retries and cancel timers on pane close
- **server:** keep streams intact in liveStreams.stop() so close() destroys them (#2112)
- **work:** build live work.patch prior only while an event stream is open
- **work:** send prior null on live work.patch frames needing no prior
- **work:** refresh compact overview on unheld backlog patch without prior
- **work:** keep work.patch prior on live stream frames only
- **work:** maintain compact overview totals incrementally
- **work:** apply streamed updates to the compact overview
- **work:** merge only new or repositioned history records
- **work:** load a bounded overview for the compact pane
- **work:** retry failed pane and transcript reads with backoff
- **work:** keep the public ledger allowlist in the projection
- **work:** retry failed file reads in the viewer
- **work:** refresh the ledger after a turn archive
- **work:** publish history once and recover failed reads
- **work:** load file records alongside their changes
- **work:** load ledger history on demand

## 5.20.0 (2026-12-10)

### Features

- **claude-code:** mark a written message accepted at its replay; untake it if never replayed
- **claude-code:** an agent whose idle process can take a message reads as free, not waiting
- **claude-code:** a model change that waits for the running process reads as the next one's

### Fixes

- **codex:** mark network failures from structured codexErrorInfo
- **claude-code:** one rule for when a setting change forgets what turns reported
- **claude-code:** a turn the CLI starts itself reports the process's effort, not a later setting
- **claude-code:** read the owed reports only where the stdin rule offers them
- **claude-code:** read again whether the agent is free when its process's admission can change
- **codex:** preserve quota mark from error notification on turn/completed
- **claude-code:** exempt only a change that waits on the running process, worded by what changed

## 5.19.1 (2026-12-10)

### Fixes

- **server:** a failed turn the CLI started itself raises no need, alert or failed state
- **server:** a failed turn the CLI started itself offers no Retry, which would rerun the work
- **server:** a turn the CLI started itself fails without throwing out of the process's close

## 5.19.0 (2026-12-10)

### Features

- **app:** ask before a save that stops an agent's running work
- **claude-code:** a save that narrows a running process's grant asks first
- **claude-code:** tell whether a save narrows a running process's grant

### Fixes

- **claude-code:** a process whose grant a save narrowed in its first turn doesn't run on
- **claude-code:** the grant control at the spawn is registered only where the runtime offers one
- **claude-code:** a narrowing save asks from the spawn, comparing the grant before with after
- **claude-code:** a narrowing check compares no first-turn rules, and keeping says nothing

## 5.18.1 (2026-12-10)

### Fixes

- **claude-code:** only a turn's reply with words takes the idle Stop's line
- **claude-code:** an idle Stop's line goes under a written message's reply too, the newest
- **app:** the idle Stop's line names the person only for their own Stop
- **claude-code:** an idle Stop must say who stopped the process, never assumed to be the person
- **claude-code:** an idle Stop says who stopped the background work, under the process's last reply

## 5.18.0 (2026-12-10)

### Features

- **claude-code:** a message enters the agent's idle process when nothing about it changed

### Fixes

- **claude-code:** a message the person stopped isn't run again in a new process
- **claude-code:** a process that refuses a message at the write takes no more messages
- **claude-code:** one rule decides which messages may use the live process
- **claude-code:** record a written message's prompt in UAT recording mode, as a first turn's is
- **claude-code:** a message waits while the process owes a report, so the report isn't its turn
- **claude-code:** a written message whose session is too large starts over at the exit, once
- **claude-code:** admit a message only while the agent is on the backend that runs the process
- **claude-code:** a message with an attached file waits for the exit, not fails at the write
- **claude-code:** leave a first turn's own rules out of the admission comparison
- **claude-code:** a message its process never took goes back, and admission compares the folder

## 5.17.2 (2026-12-10)

### Fixes

- **claude-code:** a live process keeps only the ended turns that still own a running task

## 5.17.1 (2026-12-10)

### Fixes

- **ci:** restore Ubuntu's apt archive when a runner image omits it

## 5.17.0 (2026-12-10)

### Features

- **claude-code:** a turn ends at its result while its process runs on its background work

### Fixes

- **claude-code:** a crash wake with no job doesn't say the work may still run
- **claude-code:** a crash wake with no job to name says the work ended
- **claude-code:** wake the agent when Postbox ends a subagent or a /loop it ran, not only jobs
- **claude-code:** after a crash, tell the agent to check before starting a job again
- **claude-code:** wake an idle agent once when Postbox stops its process's jobs
- **claude-code:** a store outage stops a process that ran on past its turn
- **claude-code:** a message waiting in the inbox starts when the live process exits
- **claude-code:** a live process's Stop is bounded, and keeps what waited, its jobs and its rules
- **claude-code:** a retiring process's result ends no turn, and test the token guards
- **wakes:** no alarm for a wake the network took while its schedule retries

## 5.16.0 (2026-12-10)

### Features

- **codex:** add optional model_context_window setting and display reported window

### Fixes

- **claude-code:** wait a short grace for an owed report, not the work ceiling
- **claude-code:** owe a report only for a backgrounded task, and not to a wakeup's turn
- **claude-code:** keep held-open stdin open while a task's report is owed
- **claude-code:** hold stdin open past a result while the CLI's work runs, under its own limit
- **claude-code:** read a wakeup from a message's one tool_result, as the mapper does
- **claude-code:** read a wakeup only from its own call's one successful result
- **claude-code:** count a /loop wakeup only once its own result says it's scheduled
- **claude-code:** end a held-open /loop at a wakeup's turn that schedules no new one
- **claude-code:** keep held-open stdin open while a /loop wakeup is pending
- **turns:** the Stop watchdog drops a stopped live process's record before the next turn
- **mcp:** a live Claude Code process holds the MCP token, refused once it's ending
- **ledger:** index files by path, commands by toolUseId, branches and commits

## 5.15.27 (2026-12-09)

### Fixes

- **search:** store compact document positions for each word
- **search:** tokenize plain words without possessive checks
- **search:** avoid scanning old posting slots on update
- **search:** store each posting frequency once
- **search:** limit room searches to matching entries

## 5.15.26 (2026-12-09)

### Fixes

- **privacy:** treat credential_expires_at as account data

## 5.15.25 (2026-12-09)

### Fixes

- **turns:** find a turn's end's progress blocks and published blocks through the indexes
- **store:** a held view's copy of an entry replaces it in the cards index
- **turns:** index only the cards that can still wait, kept exact at each write
- **store:** keep live events moving during snapshots
- **turns:** find the cards that may wait for the person through an index

## 5.15.24 (2026-12-09)

### Fixes

- **personas:** assign workspaces to retired personas too, live ones first
- **personas:** carry over existing handle workspaces by persona id
- **adapters:** key default local work folder by persona id (agent.<id>)

## 5.15.23 (2026-12-09)

### Fixes

- **turns:** find the reactions an agent hasn't been told of through an index
- **turns:** read a turn's own items through the turn index at its start and end
- **store:** index a turn's own items, beside the item index
- **share-back:** read pending item in shareToConversation
- **store:** read pending item in toggleReaction and correctComment
- **view:** ask the browser when a redrawn item was last said skipped
- **kiro-cli:** drop unreachable background check and test finish() on exit 0
- **adapters:** handle exit 0 without terminal result in Kiro and Antigravity
- **view:** follow a burst of item events once a frame, not once an event

## 5.15.22 (2026-12-08)

### Fixes

- **uat:** the tester refuses other sessions' messages
- **claude-code:** require no running background work and cover #2098 mutants
- **claude-code:** treat exit 0 after end_turn without result as complete

## 5.15.21 (2026-12-08)

### Fixes

- **reply-back:** read an agent's words-only replies back from the end
- **checks:** read the room's terms only for a reply with a coined term
- **codex:** inject a thread's guide only when the thread lacks it
- **codex:** give a resumed or forked thread its current guide

## 5.15.20 (2026-12-08)

### Fixes

- **agent-facts:** scope Bedrock version strip and reuse sameModel in switch triggers

## 5.15.19 (2026-12-08)

### Fixes

- **agent-facts:** normalize Bedrock inference-profile IDs in sameModel and shortModel

## 5.15.18 (2026-12-05)

### Fixes

- **app:** send holds for 100 ms at most, a finger lifting keeps a hold, and a key ends it
- **app:** a held place lasts as long as a double press, for a tap too, and no longer
- **app:** the layout stays still under a pointer that pressed, and no press is dropped by place
- **app:** an edit between two presses ends the guard on the first one’s place
- **composer:** the sending row has a class of its own, which the UAT driver leaves out
- **app:** a press guards its place, and a held control frees at a bound
- **composer:** the composer's own send holds no control, and sends go in order
- **app:** a POST that only reads holds no control, and a held one frees within 1 s
- **app:** a control that writes takes one press until its write is answered
- **composer:** a message leaves the composer with the press and shows as sending

## 5.15.17 (2026-12-05)

### Fixes

- **ranges:** an edge whose load was let go is asked for again, with the view at that edge
- **view:** the page’s own move carries less, and each line of it has a case
- **window:** a room that opens at its end asks for no range above until the view leaves the end
- **ranges:** home holds against a queued reload, and a jump skips the range in flight
- **thread:** the item a range lands above keeps its node, its speaker line moved in place
- **ranges:** home, end and a jump to kept items don’t wait for a load past an edge
- **view:** a range joining above keeps the anchor a height change still owes
- **window:** a range joins at the same cost however much the page has loaded
- **window:** a range that joins unmounts what's beyond the margin on the far side
- **window:** ask for the next range while a page of loaded items is still unmounted
- **window:** a range loaded past an edge joins the window where it is

## 5.15.16 (2026-12-04)

### Fixes

- **needs:** a late jump leaves the keyboard in an agent’s app, and lets its listener go
- **needs:** a side thread's line goes only to a card that is in it
- **needs:** a jump that lands after you went on typing leaves the keyboard where it is
- **needs:** a jump waits for its thread to open by being told, not by a look each frame
- **needs:** a jump waits for its conversation as long as it's wanted, and says why it can't land
- **needs:** an ask is in its agent's own thread, wherever the agent's turn runs now

## 5.15.15 (2026-12-04)

### Fixes

- **store:** an entry read while held is never a view its list’s held events have left
- **catch-up:** an agent far behind in a long room is told what was left out
- **work:** the ledger reads a held entry through its view, not a new index each step
- **work:** the index of changed files takes in new entries, and isn't built again
- **work:** the ledger finds an entry by the list's index, not a walk of the work
- **store:** a work.patch finds its entry by the list's index, not a walk of the work

## 5.15.14 (2026-12-04)

### Fixes

- **antigravity:** a new agent's default model is one agy lists, and an agent on the old one runs it

## 5.15.13 (2026-12-04)

### Fixes

- **remote:** build no snapshot for a remote turn whose link has no session
- **server:** Postbox starts when a stored record stops one pass of its start
- **app:** a stored quota report with no windows no longer stops its conversations from opening
- **app:** a stored session whose subagents is null no longer stops the page from loading
- **app:** a stored conversation with no list of members opens
- **app:** a stored persona with no handle no longer stops every conversation from opening
- **app:** a view that can’t be drawn says so, in place of “Loading Postbox…”
- **app:** a listener that throws on a change no longer stops the listeners after it
- **app:** an item with no kind no longer stops its conversation from loading
- **app:** one item that can’t be drawn shows as a line, and the rest of the conversation draws
- **remote:** start a never-confirmed host turn again after a restart, not Interrupted (#2088)

## 5.15.12 (2026-12-04)

### Fixes

- **remote:** send a turn's conversation whole only when its threads changed
- **remote:** hold a remote turn's next snapshot until its link has emptied

## 5.15.11 (2026-12-04)

### Fixes

- **restart:** drop a step with no label that an earlier crash left in a reply
- **turns:** a step that moves to a later part is stored whole, never as a bare patch
- **app:** the page loads when a stored reply holds a step with no label

## 5.15.10 (2026-12-04)

### Fixes

- **app:** a dismissed host card with no Resume keeps the keyboard
- **app:** Dismiss on every host turn's Interrupted, Sign-in and Lost card (#2087)
- **remote:** a host turn's card that can't be resumed any more isn't the agent's need (#2087)

## 5.15.9 (2026-12-04)

### Fixes

- **store:** log a host turn's kept reply as its own event
- **remote:** keep a host turn's kept replies out of its remoteTurn

## 5.15.8 (2026-12-03)

### Fixes

- **remote:** stop a lingering remote Codex process after its turn completes

## 5.15.7 (2026-11-30)

### Fixes

- **uat:** the run's reading of cards and reviews holds off screen, too
- **uat:** reading an app below the view doesn't load the app again
- **uat:** the tester's look reads replies below the view, too
- **uat:** the tester reads replies below the view, which the transcript skips

## 5.15.6 (2026-11-29)

### Fixes

- **antigravity:** keep a failed context lookup that a turn stopped late
- **antigravity:** give way to the next turn even after a lookup has answered, and bound the wait
- **antigravity:** have a context lookup give way to its session's next turn
- **antigravity:** settle a context lookup whose process outlives its stop
- **antigravity:** stop the context lookup as a process group, and test its guards
- **antigravity:** look up the context window off the turn, once per CLI version and model
- **antigravity:** wait for the context lookup process to exit
- **antigravity:** read session context windows from agy

## 5.15.5 (2026-11-29)

### Fixes

- **server:** drop a Claude Code session's messaging socket and token as Postbox starts
- **composer:** a stalled upload says the connection dropped, not that the file was too big
- **server:** lift the 300 s whole-request limit, and give each request body a deadline of its own
- **delivery:** keep the posted-since index when an item moves
- **claude-code:** refuse other sessions' messages in every session Postbox starts
- **delivery:** index final posts for queued turns
- **delivery:** derive posted-since context when an entry is taken

## 5.15.4 (2026-11-29)

### Fixes

- **guide:** say write names without @ once, with its example, in every room turn
- **turns:** name three or more wakers as a list
- **guide:** tell agents to write names without @ in a closing line
- **turns:** tell an agent its waker only reacted to its reply and did no work

## 5.15.3 (2026-11-29)

### Fixes

- **cards:** a second answer on a refusal card is refused at once, never waiting on the first
- **remote:** name an agent's host folder agent.<id>, apart from every handle's folder
- **cards:** an answer that waited on a refusal card closed by another writer is a repeat
- **cards:** an answer that waits on a refusal card's Always allow learns how it went
- **cards:** refuse a repeat answer as answered when the first is already published
- **cards:** a repeat answer to a card is refused as answered and raises no error
- **cards:** Stop on an allowed call and Retry on a failed reply act once behind a held commit
- **remote:** key an agent's default folder on a host by its id, not its handle
- **cards:** tell an answer refused mid-answer to answer again if the card stays open
- **cards:** one answer at a time on a refusal card, claimed before Always's settings write
- **cards:** a refusal's Always allow that loses its race takes its rule back
- **cards:** refuse a second Always allow after its write, and name a held withdrawal or close
- **cards:** a tool request, wake request, proposal or download card answered twice takes effect once
- **cards:** a card answered twice behind a held commit takes effect once

## 5.15.2 (2026-11-29)

### Fixes

- **codex:** log only Codex's own refusal of skills/extraRoots/set
- **codex:** log a failed skills/extraRoots/set, once for each error

## 5.15.1 (2026-11-29)

### Fixes

- **codex:** request approval for local macOS browser launches

## 5.15.0 (2026-11-29)

### Features

- **kit:** add scrubber and stepper controls for explorable apps

### Fixes

- **kit:** pause playback when a step does not advance
- **kit:** recheck playback after the replay callback

## 5.14.0 (2026-11-28)

### Features

- **lint:** fail a process-group kill that doesn't go through signalGroupId
- **shared:** one guard in front of every process-group signal

### Fixes

- **security:** signalGroupId refuses this process's own pid
- **lint:** the group-kill rule also catches kill?.(-, kill (- and kill(0,
- **tools:** send the tools' group signals through the shared guard
- **server:** send every server group signal through the shared guard

## 5.13.0 (2026-11-28)

### Features

- **composer:** an attachment's chip shows how much of its upload has gone

### Fixes

- **composer:** a Remove while the page token is fetched again raises no notice
- **composer:** stop an upload when its chip is removed
- **composer:** an upload's progress keeps focus on the chip's Remove button

## 5.12.1 (2026-11-28)

### Fixes

- **kiro:** refuse a linked settings folder on this computer as on a host
- **store:** a stale lock draft that can't be removed no longer stops the store starting
- **server:** a lock draft that can't be removed after its link no longer undoes the claim
- **store:** read a bare-pid store.lock by the same rule as postbox.lock
- **server:** say what to do when the data folder’s disk has no hard links
- **server:** leave no lock draft behind a failed write, and sweep stale ones
- **home:** release only a postbox.lock that holds this run’s pid
- **home:** take over a stale postbox.lock only under a takeover file
- **kiro:** keep isolated host settings inside the persona home
- **home:** publish postbox.lock atomically via temp file and link
- **kiro:** make a host persona's Kiro home only its owner can read
- **kiro:** turn memory off in an Isolated persona's own Kiro home on a host

## 5.12.0 (2026-11-28)

### Features

- **kit:** add postbox.graph for clustered d3-force network visuals

### Fixes

- **kit:** distinguish graph edges with arrow characters in node ids
- **kit:** keep dense graph drawings within their canvas

## 5.11.3 (2026-11-28)

### Fixes

- **ui:** drop a line with no selector at the end of workbench.css
- **ui:** icons keep the text's forced color in forced colors
- **ui:** the settings buttons' gear icon is a gear, not a sun
- **upload:** ask only for what's left of a declared upload near its end
- **upload:** leave the next chunk out of what the disk check counts as written
- **files:** close the file and end the answer when the page leaves mid-download
- **upload:** say what to do when the disk is shared or the upload times out
- **files:** stream a stored attachment to the page, checked as it goes
- **blobs:** sweep a draft carrying this process's own pid at start
- **blobs:** remove the drafts a killed or crashed Postbox left, at start
- **upload:** an upload the browser stops sending is a 400, not a server fault
- **upload:** stream an attachment to disk with no fixed size limit

## 5.11.2 (2026-11-28)

### Fixes

- **adapters:** move an agent's branch only once the commit's index is in place

## 5.11.1 (2026-11-28)

### Fixes

- **hosted:** a read outside an agent's folders offers no Always allow on a hosted server
- **hosted:** the demo's projects are seeded without a folder on the server
- **hosted:** a conversation's read folders saved before are ignored too

## 5.11.0 (2026-11-28)

### Features

- **view-app:** capture a marked review region at its review width
- **review:** tell the agent what the app has under a marked region
- **review:** mark a point or a box anywhere on an app in its review, and comment on it
- **review:** a comment on an app can carry a region the person marked

### Fixes

- **review:** re-arm ResizeObserver when marks layer moves or paints detached
- **view-app:** report the actual captured y slice when the app height changed
- **view-app:** pass fullPage with clip for regions below 4000 px
- **view-app:** clip tall region captures to one window height and prove block GC in leak spec
- **review:** separate app content under a mark from the person’s comment and use innerText
- **mcp:** restore view_app and review_block guidance and omit region.under from schema
- **review:** keep answered app reviews full height so bottom regions stay aligned
- **review:** strip bidi/invisible chars in underOf and test view_app region bounds
- **review:** share nextRegion, disable mark without frame, add touch and guard tests
- **review:** release a review’s mark layer when its room leaves the page
- **review:** keep a marked region in px with its frame's size, drawn only at that width
- **review:** a region's blank box takes no number from the next mark
- **review:** number a new mark past the open region box, and check where typed text lands
- **review:** keep a region's typed text when another box opens, and set drawn regions off the app
- **review:** number a draft's region past an agent's on the page, and draw regions as marks
- **review:** keep every review's region layer, renumber a region an agent took first
- **review:** keep a region's text as a draft on Edit, and keep "region N" for marked regions

## 5.10.1 (2026-11-28)

### Fixes

- **hosted:** clear saved conversation folders by reading pending sessions
- **hosted:** a folder on the server saved before is ignored, for agents, conversations and projects
- **hosted:** a conversation's folder refusal says what is so for where its agent runs
- **hosted:** agents.json that gives an agent a folder starts a hosted Postbox

## 5.10.0 (2026-11-28)

### Features

- **conformance:** run the backend checks with each cli's version
- **conformance:** check that agy reads postbox's rules within its limit
- **conformance:** check what codex saved and sent of postbox's guide
- **uat:** show each held step in the report's timeline, with when and why
- **uat:** record the runner's exit code in run.json
- **adapters:** load postbox's skills on a remote host from its installed copy
- **remote:** ship postbox's agent plugin with the host install

### Fixes

- **conformance:** the codex probe opens with postbox's skills off, not as a host turn
- **remote:** ship only a skill's files from agent-plugin, leaving strays behind

## 5.9.7 (2026-11-28)

### Fixes

- **turn-stop:** a stop refuses by store, which no server code passes
- **threads:** an agent may post a topic thread's outcome, and the guide says when to open one
- **turn-stop:** a turn's stop names who stopped it, with no default

## 5.9.6 (2026-11-28)

### Fixes

- **permissions:** a gone agent's refusal error says nothing else is needed
- **permissions:** allowing a refusal whose session is gone says so
- **permissions:** Allow once on a refusal reads the session as written, held writes included

## 5.9.5 (2026-11-28)

### Fixes

- **claude-code:** start a forked session too large to go on over, and keep no branch point in it
- **claude-code:** start a session too large to go on over once, as Kiro's is

## 5.9.4 (2026-11-28)

### Fixes

- **check:** a fixed label cut by the page is still reported, at no more cost per label
- **check:** a box's hidden axis cuts before its scroll clip, and spec cases for each rule
- **check:** text a scroll box scrolled past the window's edge isn't cut off by the page

## 5.9.3 (2026-11-28)

### Fixes

- **needs:** every stopped turn settles to the state of the need it leaves
- **needs:** a clock-stopped or hung turn's agent needs you from the stop
- **needs:** a run clock's or hung turn's stop leaves its card counting
- **remote:** a host turn marked interrupted clears the stopped mark
- **needs:** only the person's stop keeps a turn's cards quiet
- **needs:** keep a stopped turn's cards quiet after another answer or a restart

## 5.9.2 (2026-11-28)

### Fixes

- **view-app:** a thread with no known root finds its own card, and the pre-review's smaller fixes
- **view-app:** one browser card per conversation, and the person's answer settles every one
- **view-app:** one browser card at a time, and every agent carries on instead of waiting
- **ui:** a repaint that keeps focus counts scroll-stop boxes in place, stop or not
- **a11y:** five more scroll boxes take a tab stop only while they scroll
- **view-app:** every agent told to wait on the browser card hears its answer

## 5.9.1 (2026-11-28)

### Fixes

- **hosted:** no folder on the server for an agent or a conversation

## 5.9.0 (2026-11-28)

### Features

- **models:** the Model field orders, marks and picks by how each model's last turn ended

### Fixes

- **deploy:** the agent host's role may have Bedrock turn a model on at its first call

## 5.8.0 (2026-11-28)

### Features

- **hosts:** show a host's harness that isn't signed in on its card and under Runs on
- **lint:** flag citation shorthands

### Fixes

- **glossary:** keep the matchers of the last 8 glossaries, not only the last one
- **hosts:** Runs on's sign-in warning names the login command in its sentence
- **glossary:** count polytonic Greek, Cyrillic's supplement and a combining accent as letters
- **agents:** a hand-off never shows its sender as waiting behind another agent
- **glossary:** keep a term out of Vietnamese words, decomposed accents and accented possessives
- **glossary:** check an entity's start in each branch's one lookbehind
- **glossary:** keep a term out of accented words, contractions and dash-joined ranges
- **glossary:** redraw an earlier reply when a dash or quote variant is defined
- **glossary:** build a room's matcher once, in one pass per term
- **glossary:** the minus sign and the figure dash link like a hyphen
- **lint:** a dash variant of a defined term isn't flagged
- **markdown:** a glossary term doesn't link inside an HTML entity
- **markdown:** dash and quote variants link the same term
- **markdown:** a short term doesn't link inside another word

## 5.7.2 (2026-11-28)

### Fixes

- **hosted:** a hosted conversation's plus menu offers no project folder to add from
- **hosted:** a project on a hosted Postbox is its name, with no folder on the server
- **steps:** an output box starts with its tab stop, until it's laid out and fits
- **steps:** a step's or a command's output takes a tab stop only while it scrolls

## 5.7.1 (2026-11-28)

### Fixes

- **codex:** a Codex error that isn't text fails its turn instead of hanging it
- **adapters:** clean and cut a request Codex refuses before the person reads it
- **adapters:** clean and cut what Codex says of a failed turn before the person reads it
- **adapters:** give a failed Codex turn's reason from turn/completed

## 5.7.0 (2026-11-27)

### Features

- **uat:** a scroll interrupt pages the conversation while a reply streams
- **remote:** ask each harness on a host whether it's signed in, at each connect

### Fixes

- **uat:** a scroll move tells the tester only the view its own sample read
- **codex:** build the local app-server's arguments only for a local turn
- **codex:** build the project_root_markers marker from the data folder lock's own name
- **remote:** tell a sign-out again when its notice failed, and word it for after the turn
- **remote:** type the login command a turn's sign-in notice names
- **remote:** tell a host's signed-out answer once, and test each harness's login command
- **remote:** a turn's start asks the host's sign-ins without waiting for the answer
- **remote:** keep a host's unchanged sign-in answer, and only known method names
- **uat:** sample the view twice a move, so view-moved compares a pair while the reply streams
- **uat:** key view-moved's findings by sample, so two moves in one step are both kept
- **uat:** say whether the agent still worked at each scroll, and back the scroll wait with a timer
- **adapters:** a Codex agent in the data folder inside a clone stops its AGENTS.md walk there
- **remote:** a turn's start asks the host now whether its harness is signed in

## 5.6.0 (2026-11-27)

### Features

- **uat:** fail a run whose screenshot shows text over text, cut off or broken
- **kit:** check text run into a control and words broken mid-word

### Fixes

- **kit:** skip text sitting right in a closed details, not only its child elements
- **app:** a block's title keeps its longest word whole in a narrow head
- **app:** a step's long output shows its newest lines
- **kit:** count a closed details' content as hidden
- **kit:** only a control missing at the point counts as not showing
- **uat:** put a view that was at the end back at the end, and draw inside try
- **kit:** a control not drawn at the point where it meets text doesn't show there
- **uat:** leave a view that followed the end following it after the layout check
- **uat:** draw every item while Postbox's layout check measures
- **kit:** undo the skipped-content and floating-pair changes to the shared checks
- **kit:** one floating over the other isn't text running into a control
- **kit:** don't measure content the browser skips off screen
- **kit:** exempt a cut-off label only when the box that cuts it fades it
- **kit:** a control floats over text only when its fixed box doesn't hold the text
- **uat:** add a screenshot's layout findings only once it's read whole
- **kit:** count only a gradient fade on the box that cuts as shortened
- **kit:** hide text under a control only when the control floats with the window
- **uat:** list a screenshot text-layout can't read as unverified
- **uat:** keep the page's own animation frames while the layout check runs
- **kit:** let an opaque control over text hide it, and skip breaks asked for
- **kit:** count text faded out with a mask as shortened on purpose

## 5.5.2 (2026-11-27)

### Fixes

- **remote:** clean the daemon's refusal, git's remote lines and the browser install's error
- **remote:** clean what ssh or a host said before a host's error quotes it
- **steps:** a running call's output on its step never starts with half a character
- **text:** cleanSaid is cleanLines with line breaks as spaces, so both drop lone halves
- **adapters:** Claude Code's, Kiro's and Antigravity's exit errors keep their stderr's end
- **adapters:** decode a CLI's stderr as one stream, so a split character stays whole
- **adapters:** CLI stderr in exit errors is cleaned, and never starts mid-character

## 5.5.1 (2026-11-27)

### Fixes

- **thread:** wrap a long word, path or inline code in an agent's words
- **app:** the page clips sideways overflow, so a widening only a layout sees can't rewrap the thread

## 5.5.0 (2026-11-27)

### Features

- **deploy:** an agent host, a machine the hosted server reaches over ssh

### Fixes

- **deploy:** the agent host's start log names which value was refused, and the test holds the space

## 5.4.12 (2026-11-27)

### Fixes

- **kiro:** skip the marker scan when nothing is held and a chunk can't start one
- **kiro:** match a possible marker only where a run of space starts, so a long run is linear
- **kiro:** hold back what could become DeepSeek's tool-call marker, so a split one never shows

## 5.4.11 (2026-11-27)

### Fixes

- **ring:** a permission card during a background wait keeps the ring's waiting word
- **agents:** an agent's side-thread entry redraws as it starts or stops a background wait
- **ring:** an agent that waits only on its background work says so, and holds still
- **server:** mark a session that waits only on background work

## 5.4.10 (2026-11-27)

### Fixes

- **permissions:** clean a card's and a refusal's tool and summary as well as cutting them
- **codex:** only Postbox's server by its exact name skips the card, not a look-alike cleaned to it
- **codex:** keep a request for input's lines on its card, and clean the tool's name
- **codex:** an MCP server's words on an approval card are cleaned and bounded

## 5.4.9 (2026-11-27)

### Fixes

- **turns:** only this turn's own host link giving up keeps what it took
- **turns:** one rule for a turn that never reached its agent, keeping a host turn that runs on there
- **claude:** Claude Code's API-error line isn't reply text, so its turn reads as never reached
- **turns:** a turn that never reaches its agent gives back its waiting notices and folded lint

## 5.4.8 (2026-11-27)

### Fixes

- **remote:** a wake left to its host turn's resume retries when its agent moves here
- **wakes:** keep a wake with its own second host turn, and with a resume that couldn't start
- **wakes:** settle a wake at every exit from waiting on its host turn, and run it once
- **wakes:** a wake whose agent moved retries, and one still placed on a lost host stops
- **adapters:** a Claude Code turn that couldn't reach the API fails as a network failure
- **wakes:** a wake's host turn attached again keeps the wake, and one Postbox gives up on retries

## 5.4.7 (2026-11-27)

### Fixes

- **agy:** clean Antigravity's error words before they reach a step
- **kiro:** keep a DeepSeek marker quoted in inline code at a chunk's end
- **codex:** clean Codex's words before its tools-down step shows them, as Kiro's are
- **kiro:** drop the marker with its closing bracket too, and say split markers aren't caught
- **kiro:** drop DeepSeek's tool-call marker from the end of a reply chunk

## 5.4.6 (2026-11-27)

### Fixes

- **adapters:** give the installed index the time git gave it, and test the copy around the lock
- **adapters:** stream the commit's index into the worktree's lock
- **adapters:** hold the worktree's index lock while committing, and install the commit's index
- **adapters:** set an agent's index to its turn-end commit with read-tree --reset
- **adapters:** copy an agent's index only from a regular file, and keep what git knew of each file
- **adapters:** build an agent's turn-end commit from Postbox's own copy of its index

## 5.4.5 (2026-11-27)

### Fixes

- **view:** label an item by its words only while it has focus
- **view:** each drawing of an item gets an id of its own, so a redraw doesn't take focus
- **view:** an item is an article named by its own words, made so before it's on the page
- **view:** a card that is already a group keeps its role, and the working rows don't recount
- **view:** each transcript item says its place, so a screen reader reaches skipped ones

## 5.4.4 (2026-11-27)

### Fixes

- **needs:** a view request kept through another agent's wake doesn't ring again at its end
- **needs:** a request asked again during a wake stays its kept turn's
- **needs:** a tool or view request asked again in a later turn is that turn's need
- **needs:** a view request is turn-tied, as a tool request is
- **needs:** stopping a turn drops the need its tool or view request made
- **needs:** a host question shown at its call's end is the need at once
- **needs:** a view request rings with a notice at its turn's end
- **needs:** a tool or view request raised mid-turn is the need at once

## 5.4.3 (2026-11-27)

### Fixes

- **text:** cut a signed-in name, git's worktree refusal and a quota host at a whole character
- **remote:** forget checks both of a persona's folders on a host before removing either
- **text:** cut a job's output path and a hook's scanned text whole, and fix the sweep's notes
- **remote:** forget removes a deleted Isolated Kiro agent's home on a host too
- **adapters:** an Isolated Kiro agent's home on a host is its own, by persona id, not its handle
- **text:** cut names a backend sends, search queries and diagnostics whole
- **text:** cut what the page shortens to a length whole
- **text:** cut what a remote host and its install say whole
- **text:** cut tools' and harnesses' errors and output whole
- **text:** cut a retired app's reason and the names and text people read whole
- **claude-code:** let a turn that ends on postbox's react end with no text

## 5.4.2 (2026-11-27)

### Fixes

- **keys:** Alt+Up/Down step over a hidden item instead of onto it

## 5.4.1 (2026-11-27)

### Fixes

- **kiro:** the tool-load note's last sentence says which failure to report
- **kiro:** name both of Kiro's tool loaders in the note on loading Postbox's tools

## 5.4.0 (2026-11-27)

### Features

- **deploy:** the server's image and a CDK stack for a test deployment on AWS
- **hosted:** start a hosted Postbox from a settings file, at its public address

### Fixes

- **infra:** lower-case the domain name so a hosted zone's record resolves
- **remote:** a host keeps only a stop that names its turn, and lets go one its session also asked
- **remote:** a deleted agent's memory on a host waits for its stopping turn across a restart

## 5.3.3 (2026-11-27)

### Fixes

- **view:** Home and End are the page's only where a conversation is
- **view:** a click in a dialog's scroller keeps its Home and End
- **view:** the page takes Home and End in every room, not only a long one

## 5.3.2 (2026-11-27)

### Fixes

- **turns:** a turn the store's outage stopped gives the tools-down note back too
- **sheet:** a scroll of a sheet's body is not pulled back by its pointer hold
- **view:** a scroll the transcript hasn't heard of yet isn't undone by a pointer's hold
- **turns:** an empty reply keeps the tools-down note taken, and a stop before output gives it back
- **turns:** only a turn that never reached the agent gives the tools-down note back
- **kiro:** only a recorded mcp_connection_error reads as a server down, and Kiro's words are cleaned
- **turns:** a turn that fails gives back the tools-down note it took

## 5.3.1 (2026-11-27)

### Fixes

- **remote:** find a host turn's folder while its turn is held behind a commit
- **remote:** drop a redundant Resume check; close the held tests' store whatever its release does
- **remote:** the person's Resume of a removed conversation is refused, not an error
- **remote:** a resume, and the person's Resume, read the remote turn as written
- **remote:** read a remote turn's session as written where the read decides a write
- **chain:** tell a stopped agent its message didn't go, and to send it later
- **tools:** find the wake line before and after the scheduled wake fires
- **links:** link no room asset inside a glossary term's text
- **tools:** retarget shoot-uat's shots to what the demo shows now
- **rail:** let a long status word give way too, after the names' first letters
- **rail:** keep a room's status word whole in its sidebar row
- **ui:** start every dialog with focus inside it
- **tools:** shoot only what the demo shows, and fail on a missed shot
- **mock:** say in words what each refused block held
- **threads:** stop promising side threads on the Threads page
- **activity:** point a refused step at its card without saying where
- **markdown:** match no glossary term inside a link's text
- **markdown:** draw streamed math once, from its source
- **wakes:** a closed card tells its agent to send its message again, not to ask
- **wakes:** a chain counted past a lowered cap still stops with its one line
- **wakes:** an agent whose wake was held on a card is told when it goes
- **composer:** the composer no longer counts agent wakes against a limit
- **wakes:** the chain cap stops a wake with one line in the room, and no card

## 5.3.0 (2026-11-27)

### Features

- **apps:** tell only the agent of labels over a chart's marks, as the person chose

### Fixes

- **kit:** a line chart with no points draws its empty grid again
- **kit:** keep a line chart with no series on its grid, and test the cap
- **kit:** draw a line chart's x labels whole, spaced by their width
- **apps:** test a one-path grid by its subpaths, so a long path can't make the regex backtrack
- **kit:** let a part that takes focus itself open a comment on a click
- **kit:** give a line chart's end and axis labels the room they take
- **kit:** measure chart labels as they're drawn, tabular figures included
- **apps:** name hints beside an unfinished check in the waiting reply, and test a rotated label
- **apps:** cap labels over marks at three charts, and drop the false finds the integrator found
- **kit:** open a review comment on a click anywhere in a highlighted part
- **kit:** make room for long category labels on bar charts and heatmaps
- **apps:** keep the version button on the current version after Back
- **review:** send a comment typed in an open box with Submit review
- **apps:** keep hints from crowding out findings, tell them once, and off an unfinished check's note
- **apps:** a node's name is the label centered in it, so a small area chart's value still counts
- **apps:** let a rounded box drawn as a path be a node, and scale the label band vertically
- **apps:** size the label's tested band by its font, and keep area charts out of nodes
- **apps:** test the middle of a label, and let a node's name sit in its node, for text over marks
- **apps:** read only a clip the check can place, and count a ring scatter as a chart
- **apps:** catch labels on a chart's straight fit line, and keep the check within its time
- **apps:** warn the agent of chart labels drawn over the chart's dots and lines

## 5.2.1 (2026-11-27)

### Fixes

- **app:** a long project name wraps in its page's header too
- **permissions:** keep room for a rule's source beside a long tool list
- **project:** wrap a long folder on the project's page
- **apps:** bring back a review's app after another app's check while its own item is unloaded

## 5.2.0 (2026-11-27)

### Features

- **identity:** a provider for whoever a load balancer signed in, with an allow list
- **identity:** check the sign-in token a load balancer forwards

### Fixes

- **identity:** a signed-in person whose token lacks the named claims is told why
- **identity:** refuse an allow list with a part that can't be read, and test exact matching
- **identity:** a key in use stays the newest in the key store
- **identity:** the settings and the key lookup share one rule for a region
- **identity:** bound what made-up key ids can make the sign-in check do

## 5.1.1 (2026-11-27)

### Fixes

- **kiro:** sweep a long persona's agent file too, and write it new and private
- **backends:** don't follow a link the agent put at a submodule's folder
- **backends:** run the person's commands in the project's folder for an agent that starts beside it
- **kiro:** the start's sweep hashes only a regular file, so a FIFO or a device can't hang it
- **kiro:** the start's sweep follows a linked agents folder, as the turn's own files do
- **kiro:** the start's sweep never follows a link at agents, and removes only its turn's file
- **kiro:** the record's log line names it and what to check, and the test reads both
- **kiro:** a record the start can't rewrite doesn't stop Postbox, and the log says why
- **kiro:** an agent file a killed Postbox left in a Kiro home is removed at start
- **backends:** give Antigravity agents worktrees with the project's submodules
- **backends:** start each Antigravity agent in a folder of its own where it has no worktree

## 5.1.0 (2026-11-27)

### Features

- **tools:** a local sign-off script that fails loudly and talks while it waits

### Fixes

- **antigravity:** the plugin is written and removed only in a plain folder Postbox owns
- **antigravity:** the start's sweep hashes only a regular mcp_config.json, so a FIFO can't hang it
- **tools:** signoff names the git version merge-tree needs when git is too old
- **tools:** signoff's Biome at each commit skips merge commits
- **tools:** signoff's base fetch fails rather than waiting on a credential prompt
- **tools:** a gh call that hangs fails the sign-off after two minutes
- **tools:** signoff drops the toolchain step, which only the local gate needed
- **antigravity:** the start's sweep never follows a link, and removes only the plugin its turn wrote
- **tools:** signoff reads the browser passes from CI and runs no local gate
- **tools:** step 2 reads workflows with Windows line endings, and the docs' Node sentence is back
- **tools:** step 4's base-comparing lints use the fetched base, not origin/<base>
- **antigravity:** a plugin is unnoted only when it's truly gone, and the mode test skips as root
- **antigravity:** a plugin the turn couldn't remove stays noted for the next start
- **antigravity:** a plugin a killed Postbox left in an agent's folder is removed at start
- **tools:** signoff reads step 3's changed files with -z and passes them after --
- **tools:** signoff's clean check counts untracked files whatever git's config says
- **tools:** signoff fetches the base from the pull request's base repository
- **tools:** signoff's step 2 fails on any node-version it can't read
- **tools:** a signal during the sign-off's long parts reaches the command, then cleans up
- **tools:** step 2 reads a matrix's block lists and include entries, and fails on what it can't read
- **tools:** the gate log is written only when the tree and HEAD held through the run
- **tools:** step 6's failure names GitHub's checks once, not twice

## 5.0.1 (2026-11-27)

### Fixes

- **needs:** Stop keeps the block a woken turn kept as the need
- **needs:** an asking block counts from when its turn shows or asks it again (#1748)
- **threads:** wake an agent an @-mention names, after a reaction to its reply too

## 5.0.0 (2026-11-27)

### Breaking changes

- **backends:** remove the Agent SDK backend

### Features

- **backends:** run what a store holds on the Agent SDK on Claude Code
- **app:** link to one message with m=, and Copy link under each

### Fixes

- **server:** give Postbox's Haiku calls only their own prompt
- **nav:** a message's address with Work, opened in a window too narrow for it, leaves Work out
- **css:** a message's Copy link wrapped to a line of its own lines up with the row
- **nav:** a message's address focuses the message, and says at once when it isn't there
- **nav:** a message's address opens the Work left open in its conversation
- **app:** Copy link fits a side thread's row, so its actions stay on one line
- **uat:** don’t count Postbox’s Haiku calls as the faulted agent’s turn
- **server:** give Postbox’s Haiku calls a one-line system prompt, and record them
- **app:** a row of a message's actions wraps between them, so the reactions stay on one line
- **app:** the actions' drawn icons have their own attribute, so the reactions keep their pictures
- **app:** every action's icon drawn by its action, shown in forced colors, and a copy glyph
- **app:** a message's Copy link costs no element, an icon drawn by its button
- **app:** make a message's Copy link when the message is wanted, first in its row
- **app:** going to a message keeps Work's open item unless Work was full screen
- **app:** going to a message keeps the item open in Work beside the thread
- **app:** going to a message shows it beside full-screen Work, and says when it's gone
- **app:** going to a message on purpose goes there every time, with Work kept
- **app:** a message's address keeps the pane, and Back to it doesn't pull the view

## 4.52.9 (2026-11-27)

### Fixes

- **personas:** a persona deleted after a shutdown stopped waiting is forgotten at once
- **personas:** a shutdown that stops waiting for a deleted agent's turn forgets it then
- **personas:** a deleted persona is forgotten only once its stopped turns have exited
- **adapters:** Kiro CLI and Antigravity refuse /compact, with the reason

## 4.52.8 (2026-11-27)

### Fixes

- **uat:** a chip pressed as a button goes by the name the tester reads
- **uat:** a whole label and description is matched before any part of a chip's text
- **uat:** a chip's label is never cut in what the tester reads
- **uat:** a chip reads as "label — description", and a whole label picks its chip first
- **uat:** a choice's option named with a newline, a colon or another dash is found

## 4.52.7 (2026-11-27)

### Fixes

- **stop:** a job's Stop in flight is kept per reply, and focus holds when a stopped reply redraws
- **stop:** a job's Stop stays pressed and focused across a refill of its reply

## 4.52.6 (2026-11-27)

### Fixes

- **review:** an answer that landed before a click doesn't take what the click sent
- **review:** unmark only what a refused answer sent, so another answer's comments aren't sent again
- **review:** let any landed answer, a dismissal included, take the comments sent before it
- **review:** take a sent comment out of the draft only once its answer landed
- **review:** take back what a settled answer sent where the newer revision is drawn
- **review:** keep the newer revision's draft over a reload after an old answer settles
- **review:** take back only what a settled answer sent when the review was revised
- **review:** keep a draft started on a newer revision when an older answer settles

## 4.52.5 (2026-11-27)

### Fixes

- **mentions:** a mention with a format character shows as a mention, as it wakes
- **mentions:** a copied line whose mention carries a format character is still a copy
- **mentions:** an invisible format character in an @handle no longer stops the wake (#1840)

## 4.52.4 (2026-11-26)

### Fixes

- **view:** a pointer resting on a button holds it beside a reply at its estimate
- **sheets:** an agent sheet takes hold of what's pressed as it's pressed
- **view:** a press holds what it pressed beside a reply at its estimate

## 4.52.3 (2026-11-26)

### Fixes

- **adapters:** a project whose repository has submodules keeps the project's folder
- **adapters:** keep a turn-end commit's status and add out of a nested repository that arrives late
- **adapters:** read a worktree's status only once it holds no nested repository
- **adapters:** no turn-end commit of a worktree that holds a repository of its own
- **adapters:** commit only in the worktree Postbox made, on the agent's own branch
- **adapters:** a turn-end commit skips any conflict, and a bisect in progress
- **adapters:** a turn-end commit skips a half-done merge, and sees every new file
- **adapters:** the commit at an Antigravity turn's end is never signed
- **adapters:** Postbox commits what an Antigravity turn left in its worktree
- **adapters:** the worktree note comes last in agy's rules, and the hook's reads are tested
- **adapters:** the worktree note doesn't guess a branch git's files don't name
- **adapters:** Run everything gets the worktree note, and a reftable stub isn't a branch
- **adapters:** an add stopped before git wrote its record's HEAD is still made again
- **adapters:** no worktree note without agy's hook, and no worktree whose record is gone
- **adapters:** the worktree note names the branch the agent's worktree is on now
- **adapters:** an Antigravity agent in its worktree is told its branch, which the person merges
- **adapters:** an agent in its own worktree reads the project's folder with no card
- **adapters:** a ready agent worktree costs no git, and a reused handle gets its own branch
- **adapters:** remove only an agent's own worktree record, never prune the person's
- **adapters:** clear git's own record of a half-made worktree whose folder is gone
- **adapters:** a failed worktree add that made no folder removes nothing
- **adapters:** keep a worktree someone locked, and pin the worktree git guards
- **adapters:** clean up only a worktree Postbox made and git didn't finish
- **adapters:** routine git in an agent's worktree, and no half-made worktree
- **adapters:** give each Antigravity agent its own git worktree

## 4.52.2 (2026-11-26)

### Fixes

- **menu:** the room form's queue button keeps one width as its count changes
- **notices:** a notice shown whole under the pointer stays inside the window
- **notices:** mark a sheet's notices with a class, not a selector on the body
- **notices:** over a sheet one notice shows, the newest, on one line
- **menu:** no row shows above a pinned heading row, and the pick stays under it
- **uat:** the runner reads a covering notice in the measurement it already makes
- **menu:** a notice over a sheet keeps clear of a list's controls
- **menu:** every list's +, − and Edit sit in the row of its heading
- **menu:** a room's members + and − sit in the row of the Members heading

## 4.52.1 (2026-11-26)

### Fixes

- **store:** word a refusal with no version, and pin each released format's list
- **store:** record a data format number, raised only when an older Postbox can't replay
- **store:** name --data for an older branch, and pin the version compare
- **store:** refuse only a newer version's folder, and let the record only advise
- **store:** refuse a data folder a newer Postbox wrote, changing nothing

## 4.52.0 (2026-11-26)

### Features

- **menu:** a room's button opens its form, with no pop-over between

### Fixes

- **menu:** the room form's rows and queue button follow the room
- **atif:** mark a turn by time only in its step's own session
- **atif:** with no work ledger turns, place a stream with no step by time as before
- **atif:** place a stream by its step's turn, and count only turns that called a tool
- **atif:** say a trajectory without streams has no Claude Code stream, not that none was recorded
- **atif:** match a recorded stream to its turn, and count the turns with none
- **atif:** count unplaced calls on a session that has a trajectory, reply or not
- **atif:** count unplaced calls on a session that has a trajectory
- **atif:** a background job that printed nothing reads as empty after its note
- **atif:** place an agent's streams in the right one of its sessions
- **atif:** take a turn's calls from its recorded stream, with no gap left unmarked

## 4.51.6 (2026-11-26)

### Fixes

- **uat:** of two options with one label, pick the one whose description the tester named
- **blocks:** word an answer left for the turn's end as main does
- **blocks:** leave a confirm's answer to start its own turn
- **blocks:** leave a host turn's answer to come when the turn ends
- **blocks:** drop the stopped turn's hold from an answer's settle
- **app:** a press on a running reply's live steps isn't lost to a refill
- **blocks:** leave a long answer and a correction to come at the turn's end
- **blocks:** hand an agent the answer to its own block mid-turn, once
- **store:** read a thread's glossary as written where a turn's check decides on it
- **uat:** an option named with “ — ” picks the longest whole label it starts with
- **uat:** the option label fallback matches a whole label, not the first that contains it
- **uat:** match a choice option by its label when the tester names it with its description

## 4.51.5 (2026-11-26)

### Fixes

- **text:** cut an app's title, intent and check problems whole too
- **text:** cut an app version's summary whole, and test the host reply cuts

## 4.51.4 (2026-11-26)

### Fixes

- **store:** read sessions as written where the read decides a write
- **store:** read a held topic's glossary through its conversation, as written
- **store:** read threads as written where the read decides a write

## 4.51.3 (2026-11-26)

### Fixes

- **adapters:** a command to an agent with no registered backend is posted, as before
- **adapters:** refuse /compact for a Codex agent with nothing to compact
- **ui:** a compaction with no counts shows none, not NaN
- **adapters:** /compact on a Codex agent runs Codex's compaction, not a prompt
- **adapters:** list the checkout's rules by path, and match a linked data folder
- **adapters:** keep the checkout's CLAUDE.md files too, and pin none on a host
- **adapters:** keep the checkout's AGENTS.md from claude agents in its data folder

## 4.51.2 (2026-11-26)

### Fixes

- **agent-sdk:** the stopped work’s summary reaches the agent as one cut line
- **text:** a step’s output tail and a one-character glimpse are cut whole too
- **text:** cut the clip helpers and step text only at a whole character
- **agent-sdk:** tell of a stopped background subagent while it was still talking
- **agent-sdk:** wait for background work as long as a host turn does, and say what was stopped
- **apps:** let an app mounted under a resting pointer take it once its item renders
- **remote:** a deleted agent's memory on a host waits for its turn there to stop

## 4.51.1 (2026-11-26)

### Fixes

- **review:** an app’s hint in a review is kept by the review, not by the app
- **review:** an app mounted afresh in a review shows no hint from an earlier frame
- **assets:** say a dropped release is dropped, and test it
- **assets:** log a disagreement either way, and never count a kept file as unclaimed
- **assets:** the load deletes a released file only when a recount agrees
- **uat:** a select field with no option the tester named fails the step
- **review:** let go of grafted review blocks the page dropped, and keep only a mounted app
- **review:** keep an app's frame while the person comments on it in a review

## 4.51.0 (2026-11-26)

### Features

- **agents:** show an agent retrying after a provider's failure, without an alarm
- **turns:** retry a turn its provider failed, and tell the waiting agents when retries run out
- **failures:** classify a provider's passing error by its HTTP status

### Fixes

- **checks:** a table flagged with questions is still asked for, in one reply
- **checks:** the lint turn says show the block only if it's for the person
- **checks:** say a form or choice is for the person, and to @-mention an agent instead
- **atif:** take a host turn's background output as its call's own from a snapshot
- **atif:** give a background command a result from a data folder's snapshot too
- **server:** let a response that's still going not hold Postbox's close
- **server:** keep an idle connection open longer than clients pool one
- **app:** a session event reads only the replies drawn on the page
- **turns:** list a retried turn's Postbox writes before its own steps
- **turns:** name the Postbox calls that wrote, as noteAnswer keeps them, in a retry's check
- **turns:** a retried turn whose only work was a Postbox tool is told to check it
- **atif:** give a background command the output its call ended with
- **turns:** a refused auto-retry decides by its reply, and tells only a sent retry
- **atif:** keep a background command's own text, and say when a stored output was cut
- **atif:** give a call its whole stored output, not a step's capped text
- **turns:** a refused auto-retry needs the person, and takes back its check line
- **turns:** a provider-failed turn whose tries ran out needs the person
- **turns:** retry a provider-failed turn that started tools, told to check what ran
- **turns:** don't retry a turn the person moved past, or one that started a tool
- **turns:** end an agent's wait to retry on any other failure, Dismiss or Stop

## 4.50.0 (2026-11-26)

### Features

- **server:** a run clock's stop ends the timed run for good

### Fixes

- **text:** cut a card’s names and a write’s quoted path at a whole character too
- **remote:** a host's file error ends its sentence, and the read failure test checks nothing went
- **remote:** a refused memory removal is logged on the host and names its agent
- **remote:** a host's refused memory removal holds up only its own persona
- **server:** say an ended run was stopped, and keep its end in a snapshot's export
- **text:** cut the rest of the text these files show only at a whole character
- **text:** cut text agents and the person read only at a whole character

## 4.49.1 (2026-11-26)

### Fixes

- **remote:** a host refuses an update_app with neither code nor files in the call
- **server:** a session's delete counts live agents, as its confirm does
- **app:** count live agents for the remove confirm, and say it in the docs
- **app:** make the remove confirm true, and keep the room on every path
- **app:** removing an agent from a room reads as leaving it, and keeps its history
- **apps:** remove an app's data file blobs when the call doesn't keep them
- **kiro:** match any path with ** for file tools in Auto with Shell
- **apps:** keep an app's permissions when show_app sends new files alone
- **kiro:** in Auto with Shell, file tools follow the shell's rule
- **apps:** let update_app refresh an app's data files without resending its code

## 4.49.0 (2026-11-26)

### Features

- **people:** a reply that names a person asks them, until they read it

### Fixes

- **people:** an ask older than the ones a session keeps is still read
- **people:** an ask of a person waits for that person, and only their reading ends it
- **uat:** say when the tester has had no step for five minutes while a turn is open
- **uat:** hand back what still waits after an action that was held or failed

## 4.48.0 (2026-11-26)

### Features

- **people:** what needs a person rings one person, the last to write in the room

### Fixes

- **shell:** “waits on another person” stands only where the words were “needs you”
- **shell:** a toast is judged by the need it was raised for
- **shell:** the top bar's needs button follows a need that becomes yours
- **people:** on this computer the data folder's person is one person under any account

## 4.47.0 (2026-11-26)

### Features

- **people:** a person's message says who sent it

### Fixes

- **people:** a person's first message names them in the turn it starts

## 4.46.1 (2026-11-25)

### Fixes

- **uat:** refuse a scenario agent that personas.json doesn't have

## 4.46.0 (2026-11-25)

### Features

- **settings:** one main menu, where every control is applied

### Fixes

- **uat:** the runner's delete finds the confirm over the main menu
- **settings:** a room renamed from the list shows its new title there
- **settings:** a list's bar is named for its actions, not for an Edit some lists lack
- **settings:** a room's delete confirm opens over the main menu
- **settings:** say on the page why People's and Members' controls are off
- **settings:** an arrow key in the Hosts list keeps focus on the pick

## 4.45.0 (2026-11-25)

### Features

- **people:** know who is asking, and tell agents who you say you are

### Fixes

- **people:** a turn says the person's profile is saved, not said in the room
- **uat:** a run's workspace has a fixture person's git user, not the runner's

## 4.44.0 (2026-11-25)

### Features

- **atif:** give each tool call its start time, exit code and stored output

### Fixes

- **atif:** treat a blob that can't be read as no output, not a failed export
- **atif:** don't read a stored output over 64 MiB just to keep its start
- **atif:** take a session's tool calls from its own work ledger entries

## 4.43.3 (2026-11-24)

### Fixes

- **codex:** say what to do when an answer is too long to send from the host
- **app:** move the speaker line in place, so an app after it keeps its frame
- **app:** redraw a part whose last job ends, so the ring moves to the choice
- **app:** move the speaker line when a part of an open turn ends hidden
- **app:** give a turn's speaker line to its first part the page draws

## 4.43.2 (2026-11-23)

### Fixes

- **threads:** mark a reply that only wrote before the agent's next turn is told where its reply goes
- **threads:** count a second reply in a row per exchange, not per agent
- **threads:** say in one place which of Postbox's tools are a turn's work
- **threads:** end an exchange at an agent's second reply in a row that only writes
- **kiro:** read a Postbox tool's name from the call's title
- **threads:** let a turn with nothing to add end without waking anyone
- **threads:** keep a mention from waking the agent a reaction just ended with

## 4.43.1 (2026-11-23)

### Fixes

- **codex:** fail a turn whose thread answer the host left out, instead of waiting for good
- **codex:** resume a thread without its past turns, so the answer fits a host's line

## 4.43.0 (2026-11-23)

### Features

- **review:** edit a comment you sent, as a correction after it
- **review:** let the person correct a comment after submitting a review

### Fixes

- **progress:** mark the turn a store outage reset as ended
- **checks:** read whom a reply goes back to from what the turn took
- **checks:** skip the reply-form lint for a retry's hand-off to an agent
- **permissions:** count no command in a statement with a fold
- **antigravity:** say in Auto's help that edits reach .git with Shell
- **app:** read a step as stalled when its turn has ended, not after a minute
- **review:** say an outcome is the update that keeps a closed block answered
- **review:** tell the block's agent a reviewed block is closed when it is
- **apps:** credit a check only to the turn whose reply waits for it
- **app:** show a running progress step as running until its turn ends
- **review:** refuse a correction to a deleted agent and hide Edit on a withdrawn review
- **agy:** hold #1710's allowance to what a command reaches with no card
- **agy:** in Auto with Shell, reads and edits follow the shell's rule
- **remote:** ask a host again for owed memory removals at each connection
- **text:** make TABLE_SEP linear and take write-intent code from the render
- **apps:** tie the check wait to the turn and keep wait state on Apps
- **review:** make the answered review note exact and derive answered at delivery
- **server:** count only a reply's own mentions as addressed to an agent
- **server:** don't ask for a block in a reply addressed to another agent
- **text:** a heading, quote, list item, fence or rule over a rule starts no table
- **text:** read code spans once, as the renderer does, for every reader
- **apps:** keep the check wait's timer referenced, so a test can wait it out
- **apps:** end a fix the reply carried, settle replaced waits, and wait only for a page in view
- **apps:** show_app and update_app say how the app's check went
- **review:** tell the block's agent that a reviewed review is already answered
- **review:** let a reviewer comment on a review the person already answered
- **review:** close the correction box when its text is unchanged
- **remote:** say what a host's card can know about deleted agents' memory
- **remote:** guard the memory removal in its handler, and show what a host owes
- **remote:** remove a deleted agent's memory on each host
- **review:** make a thread under a line an item of the Lines list
- **review:** after a correction is sent, focus goes to the message box
- **review:** bound corrections, keep edited the person's, and name the act apart

## 4.42.0 (2026-11-23)

### Features

- **app:** delete a project from Settings › Projects
- **app:** add and remove a conversation's agents from the Agents header
- **server:** add an agent the person has to a conversation

### Fixes

- **settings:** list a created project once the page has heard of it
- **assets:** remove bytes two refused writes of the same content left behind
- **assets:** keep a damaged file a refused write made whole again
- **assets:** remove the bytes a refused asset write put
- **app:** take the press-time hold only while following the end
- **app:** take hold of a pressed button the moment it's pressed
- **server:** cancel a deleted session's scheduled wakes with it
- **uat:** say live frames are saved for ATIF, not scanned for asset copies
- **uat:** don't count live-frame tool previews as stored asset content
- **app:** dim an off Delete project…, and count a project's every thread
- **server:** count only live agents for −'s last-agent refusal
- **app:** return focus to the composer after the Agents header's − removes one
- **app:** dim the Agents header's − while it's off
- **app:** never add a retired agent from the Agents header's +
- **app:** name the agent when − can't remove it
- **app:** never let the Agents header's − erase a conversation
- **app:** keep the last agent and retired sessions out of + and −

## 4.41.0 (2026-11-23)

### Features

- **server:** delete a project, and its conversations with it
- **remote:** relay a host's old-version turns through the new daemon
- **remote:** relay a host's old-version turns (work in progress)

### Fixes

- **uat:** round a run's Kiro credits as its report prints them
- **apps:** count a loop whose every frame is slow as a loop
- **uat:** read what the agents spent again before each report
- **uat:** record a live run's Kiro credits in its run.json
- **remote:** never cut text an agent reads inside a character
- **apps:** drop the off-screen hold, judge a run by its frames, and keep the told version
- **apps:** let the page say when an app is on screen, and count only looped frames
- **apps:** tell an app's agent when its animation loop runs on with no input
- **server:** read a project as written before writing it back
- **remote:** give a relay time to be welcomed, and relay by named version
- **server:** read projects pending, so a held delete keeps the last one
- **remote:** never drop a relayed line without telling Postbox
- **wakes:** find a conversation and its agents as written on the wake path

## 4.40.2 (2026-11-23)

### Fixes

- **uat:** read the agents' model and the budget's folders where the Agent SDK records too
- **markdown:** skip holding code spans in text with none
- **uat:** keep an AskUserQuestion's mid-turn choice in the needs-mismatch check
- **uat:** count the Agent SDK's dollars in a run's budget and report
- **markdown:** keep a code span's code as typed in plain text
- **uat:** skip needs-mismatch for a block its still-running turn showed

## 4.40.1 (2026-11-23)

### Fixes

- **apps:** a Stop that stops a waiting app check lets go of its app
- **uat:** stop waiting on apps once the bound stops the run, and report a run that throws
- **apps:** let go of an app’s fixing when its app-check turn stops or fails
- **run-clock:** say what a clock's lines did for an idle or local agent
- **run-clock:** add a holding clock's line once across restarts

## 4.40.0 (2026-11-23)

### Features

- **uat:** export a UAT run as ATIF v1.8 trajectories
- **app:** say in the persona sheet what each backend does with memory
- **review:** edit a draft comment in place before you submit

### Fixes

- **text:** end a quote's line at a lone carriage return
- **app:** hedge Antigravity's memory line, since its store is unverified
- **markdown:** end a fence's line at a lone carriage return too
- **markdown:** end a span's line at a lone carriage return, and keep it linear
- **personas:** say a Kiro agent on a host keeps memory only if Kiro does
- **markdown:** skip the fence scan when a message has no fence
- **markdown:** pair code spans only within a line, as the renderer does
- **review:** name a draft comment's place in its Edit, Delete and edit box
- **app:** say an older Claude Code's and Antigravity's memory is yours too
- **app:** say what memory a persona really has on a host, Antigravity and older Claude Code
- **uat:** name the epoch of a stream gap that came after a restart
- **uat:** keep a step with no time, without a timestamp, instead of losing the run's trajectories
- **uat:** order the jobs trigger and the legacy move merge by epoch, then seq
- **uat:** place a turn's later prompt after what the turn showed before it was sent
- **uat:** compare the checks' events across a restart's new epoch
- **review:** keep text set aside by Edit until its own place is reopened
- **review:** give focus back only to the box that had it, and follow set-aside text
- **review:** leave focus where the person put it when a new comment's box repaints
- **review:** keep a new comment's text and the person's focus when Edit opens
- **review:** keep one box open, and never drop what was typed in an edit
- **markdown:** let a list marker open a fence but never close one
- **markdown:** read code spans as the renderer does in mentions, disclosures and the lint

## 4.39.0 (2026-11-23)

### Features

- **guide:** ask agents to start each option's description with what it makes

### Fixes

- **diagrams:** take a reply's diagrams from the renderer's own output
- **diagrams:** check each diagram in a reply once
- **diagrams:** hold a turn's lint turn while the server parses its diagrams
- **diagrams:** read a reply's Mermaid fences as the renderer draws them
- **guide:** say plainly that each option is listed in the fallback
- **diagrams:** send the diagrams queued behind a hung parse to a new worker
- **diagrams:** check each reply's Mermaid syntax on the server

## 4.38.0 (2026-11-22)

### Features

- **uat:** stop every run at a cap on agent turns and wall time, on any harness
- **uat:** a run clock per agent for timed trials, off unless POSTBOX_RUN_CLOCK=1

### Fixes

- **uat:** void a timed run when a host turn ends unkilled though no stop was asked
- **uat:** poll the state without its items for the run's watch
- **uat:** keep where a run stopped at its bound through a recheck
- **uat:** give the runner's own reads of Postbox a limit, so a stalled one unwinds the run
- **uat:** time a bounded run's grace from Postbox's last answer, not the deadline
- **uat:** run the cleanup for a run still held in a wait past its wall time
- **uat:** keep a bounded run's deadline on its own timer, so a hung state read can't hold it
- **uat:** stop a bounded run on time without the state, and count every turn start
- **uat:** record no clock.turn for a turn that gets no clock line
- **uat:** void a timed run when a restart drops a host stop it can't ask again
- **uat:** word Send now's refusal for a queued message, and say how a timed run resumes
- **uat:** void a timed run when a host says the turn it stopped outlived its kill
- **uat:** count a bounded run's minutes to its watch's end, and say when it stopped
- **uat:** refuse Send now on a queued message while its run clock holds, and drop turns after expiry
- **uat:** refuse Retry and Send now while a run clock holds the agent, and drop held turns
- **uat:** a reply a run clock stopped says the clock stopped it
- **uat:** stop a host turn attached again while its run clock holds the agent

## 4.37.0 (2026-11-22)

### Features

- **uat:** record each turn's exact prompt and guide, only in UAT recording mode

### Fixes

- **uat:** record an Agent SDK query's prompt once, at its first init
- **uat:** record Antigravity's rules file once agy started, and note a restarted host turn's gap

## 4.36.7 (2026-11-22)

### Fixes

- **review:** size a diagram's frame to its drawing, so a taller start doesn't stick
- **review:** start a redrawn diagram at its height, so a press on Submit isn't lost
- **remote:** a handed-over question becomes the need only when its turn ends
- **remote:** hand a host question over only at the host's own limit
- **threads:** read a persona's missing createdAt as 0 in the legacy left check
- **threads:** don't hold an older handle-only "left" line against a newer agent
- **remote:** hand a host question over only when its limit ends it
- **threads:** tell a deleted agent apart from a new one with its handle
- **remote:** keep a host question's answers when the host ends it
- **threads:** don't ask to add back an agent the person deleted
- **needs:** alert again when the wake asks its kept block again
- **remote:** an ended host question no longer counts as open
- **remote:** a host question nobody answers stays open, as here
- **remote:** end a call whose answer already reached the agent
- **remote:** deliver a question's answer once after a restart
- **remote:** ask AskUserQuestion on a host as choice blocks
- **needs:** raise no repeat alert for the block a wake's turn kept
- **needs:** keep a block in a topic thread as the need when a wake's turn ends
- **threads:** choose a side thread's summary writer from those present
- **threads:** read a thread's conversation as written to find who left
- **threads:** never bring back a deleted agent to write or answer

## 4.36.6 (2026-11-22)

### Fixes

- **uat:** mark a quoted literal $ or ~ with ./ rather than a backslash
- **uat:** keep what quotes stop the shell expanding literal in the workspace check
- **view-app:** stop saying the agent needs you once you press Download
- **diagrams:** read on after a directive that closes on the header’s line
- **uat:** read a word in quoted and unquoted parts as one, as the shell does
- **diagrams:** skip a directive over lines before reading the diagram’s type
- **uat:** see a step into the runs' temp folder however macOS spells it
- **diagrams:** read the diagram’s type from its first line, not any line
- **diagrams:** read state notes only in state diagrams, in one pass over the lines
- **diagrams:** match notes as Mermaid does, and keep the label patterns linear
- **diagrams:** keep notes and slanted-shape labels that start like a block as written
- **uat:** name the main clone from git, not from a folder called uat-runs
- **uat:** record where a run's agents worked from the start, and keep it through a recheck
- **uat:** count a step into the runs' temp folder as outside the workspace
- **diagrams:** leave a class diagram’s arrows and annotations alone
- **diagrams:** keep class relation, state-name and other block-start labels as written
- **diagrams:** keep each line of a Markdown-string label that starts like a list item as written
- **diagrams:** show a label that starts like a list item as written
- **uat:** refuse a temp folder inside the checkout, and leave none behind when setup fails
- **uat:** keep the workspace once Postbox stops, never throw doing it, and recheck against its path
- **uat:** put a run's workspace outside the Postbox checkout, and keep it in the run's folder

## 4.36.5 (2026-11-22)

### Fixes

- **tests:** give each failed commit in store-retry's phase test its own opId
- **security:** resolve Kiro's folder spellings as the kernel does
- **security:** resolve link targets as the kernel does when judging a path

## 4.36.4 (2026-11-22)

### Fixes

- **store:** send a held Retry the recovery its wake line kept
- **store:** arm a wake scheduled behind a held commit, and read schedules as written

## 4.36.3 (2026-11-22)

### Fixes

- **markdown:** let a spaced * open no emphasis, and read code spans in linear time
- **server:** point a cut in an answer's comments at its own line
- **markdown:** tell fenced blocks from inline spans in plain text
- **server:** keep each answer's comments on its own line, readable with no session
- **server:** give the room the comments that came with the person's review
- **markdown:** read code spans left to right as the renderer does
- **markdown:** read code spans of any backtick run in plain text
- **blocks:** keep a wide table's scroll when it's drawn anew
- **markdown:** keep a placeholder-like character and code spans' stars in plain text
- **markdown:** keep the asterisks of 10**9 and 2*n as typed

## 4.36.2 (2026-11-22)

### Fixes

- **guide:** give postbox.anchors’ argument shape in the review entry
- **review:** keep the guide’s diagram-lint clause, and build the kit’s reported parts once
- **review:** keep the receipt on reviews only, wait for the answer in the spec, report it plainly
- **review:** keep a part named “the whole app” from sharing the whole-app comment’s target
- **review:** take a comment on the whole app, and say when an app names no parts
- **review:** read a saved verdict by its own key, in the receipt and the reviewers’ line
- **review:** keep a receipt of the answer a revision replaced, and say this revision needs its own

## 4.36.1 (2026-11-22)

### Fixes

- **review:** read a legacy review’s authors in revisedReview, and pin the echo count
- **review:** keep a stored comment echoed under another name beside the agent’s new reply
- **review:** take an update echoing the person’s comments; hold the author rule on show_block

## 4.36.0 (2026-11-22)

### Features

- **server:** name a step's tool only in UAT recording mode
- **server:** name the tool each activity step ran

### Fixes

- **server:** read UAT recording mode once, and test that no mirrored step names its tool when off
- **threads:** keep a relabeled head button's text where a plain one puts it
- **apps:** name the version on screen in the app bar, and pin the review exception
- **threads:** give a thread head's changing labels their widest width
- **server:** name the tool on every step a tool call makes, refused and mirrored ones too
- **threads:** set a thread head's rows by its width alone
- **app:** show times on the browser's own clock
- **threads:** keep room for a thread head's text at the panel's narrowest
- **threads:** keep a thread panel's head lines to one line each
- **apps:** never let a version Postbox couldn’t check stand in for a later one
- **apps:** stand in only a version the person was shown while its agent fixes the next
- **apps:** keep the check’s findings for the agent and show the person a plain status

## 4.35.17 (2026-11-22)

### Fixes

- **app:** cut the kept tail back a page at a time, not on every add
- **app:** cap the newest items kept for End when they're first kept
- **app:** keep at most a page of the newest items for End

## 4.35.16 (2026-11-22)

### Fixes

- **remote:** find a claude installed on a host after Postbox connected

## 4.35.15 (2026-11-22)

### Fixes

- **blocks:** keep the own import that a form's submit and table cells use
- **blocks:** write the table sort's two cell reads as two declarations
- **app:** mark a term no one defined, whatever its key
- **blocks:** read a table's cells and a field's error by own keys only
- **blocks:** read only answered values wherever a block's answer is shown
- **blocks:** name only fields the person answered in a form's receipt
- **blocks:** list every sent field in a form's receipt

## 4.35.14 (2026-11-22)

### Fixes

- **kiro:** turn memory off in the Kiro home Postbox owns

## 4.35.13 (2026-11-22)

### Fixes

- **app:** a press on the transcript's work chip isn't lost to a refill

## 4.35.12 (2026-11-22)

### Fixes

- **shell:** keep New room's error row a fixed height, and clear only its own
- **shell:** clear New room's "pick at least two" once two are picked

## 4.35.11 (2026-11-22)

### Fixes

- **wakes:** offer the quiet ending only where it ends quietly, and draw the reaction case
- **bench:** on Ctrl-C, kill a Chromium slow to close instead of waiting its full 10 s
- **store:** run a held conversation's first `!` command where its agent works
- **kit:** label stacked segments in pure black, so every label reaches 4.5:1
- **permissions:** save no rule in this computer's files for an agent on a host
- **wakes:** count only this turn's reaction when a reply that came back ends the exchange
- **uat:** give the runner's own ssh Postbox's hardening, no shared connection and no agent
- **wakes:** keep a request beside a reacted reply going back, and say a reaction stops it
- **wakes:** let a reaction to a reply that came back end the exchange
- **store:** join a new agent to a conversation started behind a held commit
- **store:** find a held conversation's agents for its first message, its retry and its topics
- **store:** send the first line of a conversation started behind a held commit

## 4.35.10 (2026-11-22)

### Fixes

- **uat:** check the guard's git settings in the workspace, where the agents' git reads them
- **uat:** pin git lfs's own transfer in the guard, and stop a run whose git picks a custom one
- **uat:** point git lfs at nothing in every run's guard, not only git-remote runs
- **server:** drop the wildcard CORS on /kit/, the stylesheet alias and bundled /media/
- **antigravity:** hold the hook's permission prompt to the call its stream shows

## 4.35.9 (2026-11-22)

### Fixes

- **antigravity:** compare a repeated error by a fingerprint of its whole text
- **antigravity:** don't show an earlier turn's error again as a failed step

## 4.35.8 (2026-11-21)

### Fixes

- **rings:** a short thinking swell is a round blob, not a spike
- **rings:** a thinking ring runs a tapered swell along its arc again
- **kiro:** tell a Kiro agent that Postbox's tools load on demand
- **composer:** hint a refused command typed after a space, and say it
- **composer:** say to remove the files too when a command is refused for them
- **composer:** keep the command hint true when files are attached
- **composer:** run or refuse Postbox's own command typed with an argument

## 4.35.7 (2026-11-21)

### Fixes

- **codex:** keep each turn out of the person's Codex memories

## 4.35.6 (2026-11-21)

### Fixes

- **shell:** open the first project when it's made from the first-run page

## 4.35.5 (2026-11-21)

### Fixes

- **turns:** end quietly only when replies going back woke the turn
- **turns:** end an agent-woken turn quietly when it takes no step and says nothing

## 4.35.4 (2026-11-21)

### Fixes

- **adapters:** keep the method of a line too long to keep whole
- **codex:** keep a message's completed text after blank deltas
- **adapters:** keep the JSON-RPC method in an empty reply's diagnosis
- **codex:** keep a message's completed text after an empty delta

## 4.35.3 (2026-11-21)

### Fixes

- **retry:** send a retried wake's reply back when its failed turn took no entries

## 4.35.2 (2026-11-21)

### Fixes

- **remote:** send a continued host turn's reply back to the agent that asked

## 4.35.1 (2026-11-21)

### Fixes

- **server:** keep no model list a harness gives after Postbox closed
- **ui:** wrap a long folder path in the delete confirm, and let a scrolling dialog body take focus
- **remote:** connect after an automatic install only while the consent is on

## 4.35.0 (2026-11-20)

### Features

- **memory:** another agent reading a reply still being written is told so

### Fixes

- **memory:** the writing note says "what it has said so far"
- **memory:** a topic thread opened on a reply still being written says so
- **memory:** a copy of a reply's line wakes no one, with or without its writing note

## 4.34.4 (2026-11-20)

### Fixes

- **agy:** run the hook once to confirm it before each run
- **agy:** keep agy's file tools off the code the hook runs
- **agy:** quote the hook's paths instead of dropping the hook
- **agy:** refuse web mcp servers in run everything with web off
- **agy:** refuse code and unknown tools in run everything's hook
- **agy:** check the hook again before each run of a turn
- **agy:** name the person's options when web off can't be kept
- **agy:** say antigravity can't enforce a limit no hook refuses
- **agy:** keep shell off and publishing off in run everything's hook
- **agy:** run the hook with this node so it can't fail open
- **agy:** refuse every web-named tool in run everything with web off
- **agy:** block browser tools and keep hook guards in bypass
- **agy:** enforce web off in run everything

## 4.34.3 (2026-11-20)

### Fixes

- **wakes:** send back only a reply with words, not blank streamed text
- **guide:** tell agents each answer continues the chain, and to end it with a reaction
- **wakes:** send every reply that names no one back, not one per chain
- **mock:** end an exchange with a reaction when thanked

## 4.34.2 (2026-11-19)

### Fixes

- **wakes:** mark a turn as from a bounce only when agents alone woke it
- **wakes:** tell an agent after a bounce that its mentions won't come back

## 4.34.1 (2026-11-18)

### Fixes

- **wakes:** don't send a reply back after a review or a thanks that mentions
- **wakes:** note a reply as sent back only once it goes
- **wakes:** send a reply that names no one back to the agent that asked

## 4.34.0 (2026-11-18)

### Features

- **ledger:** write a stopped turn's ledger end before the store closes

### Fixes

- **ledger:** a closed ledger keeps nothing, and a throw at close is logged

## 4.33.2 (2026-11-18)

### Fixes

- **remote:** keep a host's Postbox up to date by default

## 4.33.1 (2026-11-18)

### Fixes

- **codex:** enforce web choice in every permission mode
- **codex:** sort web permission test imports
- **codex:** honor web permission for built-in search

## 4.33.0 (2026-11-18)

### Features

- **live:** store a running reply's words once a window of 50 ms, not once a word
- **store:** a hook for a reply about to settle, before its patch is emitted
- **live:** a running reply's words go live, and are stored only at commit points

### Fixes

- **live:** work out once per kind whether a live frame's kind is public
- **store:** write one emit's line without a map and a list for it
- **live:** /api/state's live state leaves out the running replies' words
- **store:** ask whether an event's logged line differs only for an item.text
- **live:** send a tick's words as one frame, and none for words a commit stores in the same tick
- **live:** name the applier's frame parameter in its JSDoc
- **live:** a snapshot names its words' part only when it isn't the snapshot's own
- **live:** keep one words timer a turn, restarted as each run of words starts
- **store:** write a stored chunk's at only when it isn't its item's end
- **live:** send a text frame as a list of its fields, not an object
- **app:** apply a running reply's words while the page is ahead of its stream
- **share:** say a reply is part of a summary being written before saying it has no text

## 4.32.0 (2026-11-18)

### Features

- **tools:** judge a crash restart at 8 points across a snapshot interval, not one
- **tools:** gate crowds' CPU on the steady section, and report the crowd section's times ungated
- **tools:** measure each crowd's steady state, alone in a process and warmed

### Fixes

- **tools:** a refused comparison exits 1 with its message, and its advice names the older side
- **tools:** place crash points at fixed phases of the snapshot interval
- **tools:** refuse runs whose rows or numbers don't match, rather than judging what they share
- **tools:** judge a crash's replay as the mean and the most across its points, not point by point

## 4.31.0 (2026-11-18)

### Features

- **composer:** bars say backend, percent and window; a click opens each backend's quota

### Fixes

- **composer:** the quota line's click handlers no longer keep each visited room
- **composer:** only a window's name wraps in a word in the quota table; pin the chevron's 20 px
- **composer:** quota details stay live, bars keep their titles, a chevron shows there's more

## 4.30.0 (2026-11-18)

### Features

- **work:** list the apps and reviews the agents showed in the pane

### Fixes

- **work:** read only the new ledger entries for Apps and reviews
- **dialogs:** a project's folder goes under its name at every width
- **dialogs:** a host name with nothing to break at stays inside Settings › Hosts
- **dialogs:** Projects and persona hosts read on a phone; rows span the dialog
- **work:** close a pane that covers the conversation before showing an item
- **dialogs:** fit the window with long host names; 960 px where there's room
- **work:** hold Apps and reviews still under the pointer and focus
- **work:** show Retired on a listed app as soon as it's retired
- **work:** build the pane's apps and reviews once per ledger change
- **work:** list an app once when a side thread updated it
- **dialogs:** every centered dialog opens at the input card's width

## 4.29.1 (2026-11-18)

### Fixes

- **server:** a send held back by the stream lag goes only to the streams open when it was made
- **app:** apply a running turn's step and session frames while the page is ahead of its stream

## 4.29.0 (2026-11-18)

### Features

- **thread:** the thread panel's composer floats as the conversation's does
- **agy:** ask Antigravity's quota once as Postbox starts

### Fixes

- **thread:** the panel's rows under the card match a full-screen pane's color
- **agy:** stop the /usage probe with its turn and with Postbox's close

## 4.28.0 (2026-11-18)

### Features

- **apps:** remove the card that held an app's sends for the person to allow
- **apps:** one click starts one turn, and an app's other sends are notes

### Fixes

- **apps:** trust only the browser's snapshot of a click for an app's turn
- **apps:** one click spends itself on one turn, and notes stay small

## 4.27.0 (2026-11-18)

### Features

- **uat:** the runner keeps the live frames, and the #722 asset scan reads them
- **streams:** a stored event a page had live isn't sent to it again
- **turns:** live frames send only what changed of a step or a session
- **app:** the page applies a running turn's live frames, and its snapshot at load
- **turns:** a running turn's steps and session fields go live, stored at its commit points
- **turns:** a running turn's live buffer, with commit points for its steps, capped where built
- **streams:** the pages' streams send the store's live frames, each through its projection
- **store:** live frames take the store's held FIFO, in order with its events

### Fixes

- **composer:** say reconnecting only after a drop, not before the stream first opens
- **test:** raise the resource timing buffer the diagram probe and queue spec count in
- **turns:** Stop clears a running turn's subagents on the pages and in its snapshot
- **streams:** each stream's record of live steps is kept by reply, with no keys built
- **store:** a pending read of what nothing held touches is the published state
- **turns:** a turn's end clears its live fields; session frames coalesce and keep their order
- **turns:** the live path allocates less, and reads the stored session only when it must
- **app:** a new stream starts not behind, so the snapshot after its backlog applies
- **turns:** a stored write of a live field mid-turn replaces the buffer's value
- **turns:** a step stored outside the buffer mid-turn isn't overwritten by its older copy
- **streams:** every connect gets the running turns' live state, and session marks are per stream
- **streams:** no stored frame is built for an event every page had live
- **app:** a page that drops a live frame loads the state again
- **streams:** a live frame is built once for each way a page sees it
- **turns:** the turn's end doesn't send the pages tool calls they had live
- **turns:** a session frame doesn't send a live field equal to the stored one

## 4.26.0 (2026-11-18)

### Features

- **apps:** let an app load public data through Postbox with net.fetch
- **apps:** open a link the person clicks in an app, in a new tab
- **apps:** let an app publish its data for its agent, read with read_app
- **tools:** joining after a short drop, the live snapshot apart, and a tab to the turn's end
- **tools:** compare against main in ABBA pairs, times by paired and least ratios
- **tools:** measure a page joining mid-turn, with /api/state and reconnecting tabs
- **composer:** float the input as a card, with each quota bar filling its part
- **tools:** measure live-only progress on every backend, long turns, crowded rooms and a restart
- **work:** order the pane by what the chat is about

### Fixes

- **apps:** open an app's link from the parsed URL, never the app's string
- **bench:** stop the size's Postbox on Ctrl-C, not only Chromium
- **agent-sdk:** turn hooks off for the SDK's model listing, as for Claude Code's
- **apps:** cap net.fetch's fetches a minute across all apps
- **apps:** say why a second click on an app's link opened nothing, in the pane
- **apps:** type the guarded lookup's answer as the list it asks for
- **apps:** place net.fetch's timers, and skip a held activity patch while the store is closed
- **apps:** open one link per click in an app, and none without the click's snapshot
- **apps:** leave a link to the app's own page in the app
- **apps:** hold an app's open route to this computer and a few links a minute
- **apps:** show every net.fetch attempt, and patch the activity at most every 5 s
- **activity:** label read_app by the app it reads
- **apps:** send an app's publishes at most every 400 ms, latest only, in order
- **apps:** cap net.fetch's fetches in flight and per minute
- **apps:** keep what an app publishes in a private record, read in parts
- **apps:** give net.fetch a real deadline and keep it off environment proxies
- **apps:** refuse every IPv6 spelling of a private address in net.fetch
- **tools:** tell the measured stream the running turns, so a joining tab gets their snapshot
- **apps:** let a form in an app submit to its own script
- **composer:** the strip from the card down to the bars is one surface
- **tools:** answer the restart build's ledger git calls without a process too
- **tools:** judge times of 20 ms and more, the mappers' once, and only if two rounds agree
- **composer:** every composer keeps the same bottom padding, so the boxes sit level
- **tools:** answer the ledger's git calls without a process in the measured sections
- **composer:** only the card is drawn, so the conversation shows beside and below it
- **tools:** wait for a flush or close without running the clock ahead of real time
- **view:** give back held room only for the newest message's growth
- **view:** tell a clamp from the page, not from input, so focus and find still end following
- **tools:** time the whole event loop and CPU over each section's turns
- **tools:** restart through start() and close(), with written, snapshot and replay apart
- **view:** only your own scroll input ends following, not a clamp the page made
- **demo:** open refs.bib from In this chat in the Work file scene
- **view:** the held room gives back what a running reply grows into
- **tools:** measure progress as written, on a virtual clock, with the wire and restarts
- **work:** read hasRefs from the cached file index
- **items:** keep the newest items as the tail when a jump moves the range away from the end
- **work:** keep In this chat still while you read, and list each row once
- **work:** rank In this chat in one pass, capped, with the names it shows

## 4.25.0 (2026-11-17)

### Features

- **agy:** show Antigravity's quota in the composer, from agy's /usage

### Fixes

- **agy:** keep a report's real read time, and never let an older one replace newer figures
- **app:** toasts sit left of the right pane, as the stylesheet meant
- **agy:** report the quota after a failed turn, never hold up Stop, and gate /usage by version
- **app:** set the pane's width on its readers, so Safari's column reflows

## 4.24.0 (2026-11-17)

### Features

- **state:** the live frame's kinds and what of them reaches the browser, before anything is sent

### Fixes

- **state:** a live frame keeps only scalars by its shape, needs public state keys, and a Set
- **queue:** a cut message opens by click or Enter, and answers name the right agent
- **queue:** fetch only rows in view, keep rows still, answers in your words
- **queue:** each queued row says what is waiting, by its source

## 4.23.0 (2026-11-17)

### Features

- **turns:** a turn that dies says what it held, before its error
- **work:** open room assets and changed files in the pane, and from links in replies
- **server:** serve a room asset and a changed file for Work’s viewer

### Fixes

- **work:** skip the link pass in a conversation with nothing to link
- **server:** step back at most 3 bytes to a character’s edge in the viewer’s text
- **work:** put focus back on the reply’s link when the viewer closes
- **work:** send the viewer only the text it shows, counted in bytes
- **transcript:** a resync that keeps nothing clears and builds as main does
- **server:** answer a deleted asset with a 404 at every version
- **transcript:** a resync keeps only app items' nodes, and repaints speaker lines
- **turns:** a dead turn's record says only what holds after its end, and shows wherever it ended
- **quota:** the reset's re-arm reads the clock the early timer read
- **quota:** a reset timer that fires before its time arms again, so the reset still wakes the agent
- **transcript:** a streaming reply renders only what follows the blocks it closed
- **transcript:** a resync keeps each unchanged item node and app frame where it is

## 4.22.1 (2026-11-17)

### Fixes

- **checks:** only a turn that really failed fails its steps, and a failed step keeps its time
- **checks:** a failed turn leaves its running progress steps failed, not stalled
- **uat:** RESEND_LABEL no longer counts "gave you in full" as a resend label
- **remote:** an old host turn asked to stop reads as stopping, and keeps its row
- **remote:** settle the old host turn when an agent moves to this computer

## 4.22.0 (2026-11-17)

### Features

- **composer:** a quota line with one bar per backend the room's agents run on

### Fixes

- **composer:** let go of the quota line when its composer goes
- **composer:** a host's short name never ends on a hyphen or a dot
- **composer:** let go of quota lines hidden when they leave the page
- **composer:** tell hosts apart by the shortest distinct start, and hold the levels' order
- **composer:** measure the quota line's digits as the page draws them
- **quota:** age each window on its own, keep the most recent, name a Codex limit
- **composer:** fit the quota bars by measured width, never clipping a percent
- **composer:** measure the placeholder in the box's real font
- **quota:** merge Codex's sparse updates by window, read an event's scale once
- **composer:** quota bars share the line on a phone, backend and percent whole
- **pane:** a pane opened over the conversation leaves the column its width

## 4.21.1 (2026-11-17)

### Fixes

- **delivery:** a turn's prompt names at most three newer messages elsewhere, then counts the rest
- **remote:** a turn left on a host when its agent moves to this computer is stopped there
- **turns:** whose quota an agent uses is read from its persona as written
- **delivery:** a sender's newer message in another thread is named, and the note reads entries only
- **composer:** measure the placeholder's room without an extra layout on going back to a room
- **memory:** a turn's summary leaves out every message still waiting for its agent as an entry
- **composer:** cut the ! folder in the middle, keep the hint's parts apart in its title
- **composer:** one fixed hint row, and a placeholder that fits its own box
- **composer:** help in the placeholder, one menu for + and /, no waiting line

## 4.21.0 (2026-11-17)

### Features

- **turns:** a lost turn resends once without alarming, and quota marks the session
- **turns:** one classifier of harness failures, with quota marked by each adapter

### Fixes

- **turns:** quota marks are read as written, behind a held commit too
- **agents:** the ring and the row stop saying out of quota at the reset
- **turns:** an agent moved to another backend or computer takes that quota's mark
- **agents:** a ring resting beside an earlier reply is never a button
- **agents:** an out-of-quota agent's ring says so, and is a button only when it needs you
- **turns:** only a turn that ends well clears a quota mark
- **turns:** a quota is its backend's on the computer that runs it
- **turns:** a reply its backend refused for quota shows without an alert
- **remote:** a refused host call sent again leaves one notice
- **claude:** a rejected rate limit that overage covers doesn't mark the turn out of quota
- **turns:** quota marks its backend's agents, needs nobody and wakes them at the reset
- **turns:** a lost turn reopens what it took before anything wakes its agent
- **remote:** a turn left on the host an agent moved off is stopped, not left waiting
- **remote:** a queued host call refused for having no live turn becomes a notice entry

## 4.20.1 (2026-11-16)

### Fixes

- **store:** a step that finishes early leaves close() on its short bound
- **store:** a disk step still running is progress, up to a limit of its own

## 4.20.0 (2026-11-16)

### Features

- **turns:** Retry reopens the failed turn's entries, and the turn built from them is the retry

### Fixes

- **turns:** a Retry's marks ride on its entries, and a failed turn's entries keep their carry

## 4.19.0 (2026-11-16)

### Features

- **turns:** Turns owns the start of every turn, and the runtime's deliver goes
- **turns:** in a topic thread the line on the rest names the thread to read

### Fixes

- **turns:** the line on the rest says "for this thread's items"

## 4.18.0 (2026-11-16)

### Features

- **turns:** a turn of plain entries is given turn-input.mjs's text
- **adapters:** an input message is formatted as its text, after the room's facts

### Fixes

- **mock:** the scripted mock reads the plain message a turn answers
- **turns:** an input keeps a thread's talk, leaves out what waits, reads each entry where it is
- **guide:** the room's paragraph names what else is context, not the catch-up
- **turns:** an input carries the threads the person's messages link to

## 4.17.0 (2026-11-16)

### Features

- **inbox:** a scheduled wake coming due is a scheduled entry
- **inbox:** a thread's summary request is a command entry
- **inbox:** an app's event and its check are entries
- **inbox:** a stored queue becomes entries once, on start

### Fixes

- **inbox:** a Stop that stops a waiting summary request clears its pending summary
- **inbox:** an app's event starts a failed agent's turn, as the person's click
- **inbox:** what an entry carries in memory goes wherever the entry ends
- **inbox:** Edit and Remove refuse a person entry with no item
- **inbox:** a held message of the person's with no item survives a shutdown
- **inbox:** a converted wake for an agent that has left tells its sender
- **inbox:** converted entries keep the time their queue row waited from
- **inbox:** a conversion torn between a message's item and its entries finishes it

## 4.16.0 (2026-11-16)

### Features

- **uat:** flag an agent's shell command that leaves its run's workspace
- **queue:** the person's waiting message is theirs to edit, and a removed one is marked
- **inbox:** the person's message is an entry when it's sent
- **app:** say when an agent is out of quota, until its reset time
- **uat:** print the measures by harness, beside the mean over all of them
- **app:** say each agent's state in its row in the sidebar
- **shared:** read each agent's state from the room's records
- **delivery:** the person's decline on a wake card is an answer entry for each waker
- **delivery:** a lint turn is a check entry in its agent's inbox
- **delivery:** the person's / command is an entry in its agent's inbox
- **delivery:** the person's answer on the download card is an entry in its agent's inbox
- **delivery:** the person's answer to a refusal card is an entry in its agent's inbox
- **delivery:** the person's answer to a tool ask is an entry in its agent's inbox
- **delivery:** the person's answer to a block is an entry in its agent's inbox
- **delivery:** the person's own action starts a failed agent's turn; an event is a turn of its own

### Fixes

- **inbox:** an edit names only agents still waiting for the message
- **mentions:** a line was cut only when Postbox's note follows its ellipsis
- **inbox:** an edit that leaves a name out stops that agent's entry, as Remove does
- **mentions:** compare a copy with its item without code, once, and line by whole line
- **inbox:** an edit may leave a name out; only naming an agent it doesn't go to is refused
- **inbox:** a failed entry counts as given, so Edit is refused
- **inbox:** an edit can't change whom the person's message names
- **inbox:** an agent the person removed their message for reads that it was removed
- **send:** a resend is found by its client id before whom it goes to is worked out
- **uat:** the inboxroom persona declines any card but a wake card
- **personas:** refuse "you" as a persona's name, in any case
- **uat:** a turn that was lost is no wake, only the turn that ran
- **uat:** count who woke a turn from the entries it took
- **uat:** take each Codex thread's largest token total, not the last one read
- **send:** a message the outbox sends again carries its client id, and is stored once
- **mentions:** a message of several lines, copied whole, wakes no one
- **shared:** read an agent's jobs from its session, and say stopping again
- **uat:** make the inboxroom scenario exercise a copied line and two threads
- **uat:** say whose cost a run's agents' dollars are, and what the other harnesses report
- **shared:** say out of quota ahead of failed
- **delivery:** Always allow's note says where the rule went without the file's path
- **delivery:** a lint turn's refusal from its timer is logged, not thrown
- **delivery:** an entry that came before the person's queued message starts first
- **deliver:** keep Postbox's own marks off the message an agent is given

## 4.15.1 (2026-11-16)

### Fixes

- **uat:** add up Antigravity's model calls, and count a doubled hand-off once a turn

## 4.15.0 (2026-11-16)

### Features

- **delivery:** an @-mention is the only way one agent wakes another; wake_agent goes

### Fixes

- **uat:** the inboxroom scenario wakes only the agent each message is for
- **uat:** wake-held-on-card reads the mentions a card holds, as well as wake_agent's answer
- **remote:** the host's shim answers a gone tool with what to do instead
- **topics:** open_topic's first message wakes its mentions as prose

## 4.14.0 (2026-11-16)

### Features

- **delivery:** keep an agent's waiting messages in its queue, with Remove and Send now
- **delivery:** hand a reply's mentions over as inbox entries once it's final

### Fixes

- **delivery:** name a newer post without its sender, and cut as entryLine cuts
- **delivery:** a turn the person stops settles what it took, and its reply wakes no one
- **delivery:** a Retry resends what its turn was asked, and takes no entries that came since

## 4.13.0 (2026-11-16)

### Features

- **delivery:** store each agent's inbox as entries, behind today's queue

### Fixes

- **uat:** count a take that arrives as a put
- **server:** the Codex mapper listens for Stop only on a turn's abort signal
- **server:** words a Codex message held back reach the reply however the turn ends
- **delivery:** entry.put inserts an entry by when it arrived
- **delivery:** an entry brought back from delivered is written whole
- **server:** two Codex narrations streaming at once take turns by sentences, not spliced
- **delivery:** the page drops an inbox entry once it's delivered
- **uat:** count entries waiting elsewhere after a turn's whole take, without notices
- **delivery:** take the lead entry first, then the rest in order while they fit
- **delivery:** send the page only the inbox entries it can act on
- **delivery:** find the sessions with inboxes in the pending state

## 4.12.1 (2026-11-16)

### Fixes

- **store:** close()'s error says which disk step it waited on, and how late its own check ran
- **turns:** a copied entry line wakes no one, and an entry's cut keeps whole characters
- **app:** an agent's “N open requests” opens the side thread its block is in
- **remote:** a host turn Postbox stopped as hung notifies as info, not as an alarm
- **mentions:** read a draft line by line only when a line could be a quote
- **mentions:** give the type check the threads it found
- **mentions:** find the conversation's threads once for a message, not once a line
- **mentions:** an agent's reply that copies a line wakes no one
- **mentions:** count a line as a copy only when it holds its item's words
- **mentions:** treat any line that starts with a bracketed id as copied
- **mentions:** a quoted or copied line names an agent without waking it
- **app:** hear() keeps its JSDoc, and only an epoch frame ends a run of old frames
- **server:** the person's answer to a block names the block, for the room's other agents
- **app:** unnumbered frames tied to an event the page already has are dropped with it

## 4.12.0 (2026-11-15)

### Features

- **turns:** build what a turn is given from its inbox entries

### Fixes

- **server:** an agent reads each review thread's id, so it can resolve the ones it fixed
- **server:** the permissions panel says “this” where it said “rt”
- **turns:** count the tail's notes within its limits, and always say what it left out

## 4.11.0 (2026-11-15)

### Features

- **threads:** raise item.final once per item, when it is first final

## 4.10.0 (2026-11-15)

### Features

- **tools:** let an agent search its conversation by words

### Fixes

- **tools:** read a search hit's line through the memory service
- **tools:** follow main's thread service and guide limit in conversation search

## 4.9.0 (2026-11-14)

### Features

- **apps:** refuse an app that names a font of its own

### Fixes

- **apps:** push a tag’s attributes one by one, so many can’t overflow the stack
- **apps:** scan an app’s code in one linear pass, and allow platform fallbacks
- **apps:** read only the fonts an app applies, and allow generic families
- **apps:** take another name for a face in Postbox’s stacks as its font

## 4.8.2 (2026-11-14)

### Fixes

- **app:** a wheel turn doesn't aim the pointer at a click
- **app:** read a fixed handful of rects when a scroll takes the hold
- **app:** give only an agent's form the full sheet height
- **app:** never let a hold hide replies while following
- **app:** keep an agent sheet still while its MCP servers and skills load
- **app:** hold what you read or are about to click still while agents work

## 4.8.1 (2026-11-14)

### Fixes

- **mirror:** keep the agent as the recipient of what the person types in its terminal
- **guide:** say the catch-up is context and another agent's message is its own
- **catch-up:** name the person and who they wrote to in agents' lines

## 4.8.0 (2026-11-14)

### Features

- **apps:** refuse an app that names a font of its own
- **agent-sdk:** record each turn’s messages under POSTBOX_SDK_RECORD

### Fixes

- **adapters:** a turn’s recorder makes its folder, for every backend
- **uat:** the Codex switch triggers fail when the turn’s report is a model Codex didn’t run
- **store:** count a snapshot's rename, folder sync and pruning as steps
- **personas:** a model change drops what the last turn reported, as a backend switch does
- **uat:** report a click target that moved before the click
- **uat:** a recheck says it can’t check the switch rows, not that they never showed
- **uat:** the Codex switch trigger reads the model Codex reported for the turn
- **app:** a finished reply stays drawn when its agent starts its next turn
- **codex:** report the model Codex opened the thread with when the persona names none
- **personas:** a backend switch drops the model and effort the old backend reported
- **uat:** count a refused block as fixed only under the same id
- **store:** list a snapshot map's keys, not its entries, before its lines
- **apps:** take another name for a face in Postbox’s stacks as its font
- **blocks:** refuse an invalid block outright, and advertise each type’s schema
- **store:** give up on close() the bound after the writer's last step
- **app:** keep the Model field's help the same height when its answer comes
- **uat:** click where a button is, and fail when Save didn't take
- **store:** remove a snapshot's stale temporary file at load
- **store:** give up on close() only when the writer stops making progress
- **store:** stop a snapshot at its next piece once close() begins
- **store:** release held emits without shifting the whole held log
- **store:** trim the since() backlog in batches, not at every emit
- **store:** take the writer's queued run in one step, so a large store closes
- **uat:** agent_panel switches backend, model and effort in the persona sheet, and saves

## 4.7.2 (2026-11-14)

### Fixes

- **models:** keep a saved boilerplate's model

## 4.7.1 (2026-11-14)

### Fixes

- **models:** start a built-in boilerplate on its backend's default model
- **remote:** match an older host's exact refusal, and say when a host has no cli
- **models:** decide a backend's default model in one place

## 4.7.0 (2026-11-13)

### Features

- **remote:** list an agent's models from its host's own CLI

### Fixes

- **models:** forget a deleted host's model lists
- **remote:** say a host's Postbox is older only when it is, and at once
- **models:** drop a listed model id that starts with -

## 4.6.1 (2026-11-13)

### Fixes

- **running:** note awaiting attach again when Retry installs the state
- **attachments:** keep a typed path only when it is the blob's own hard link
- **attachments:** give agents an attached file's path with its extension
- **adapters:** let every agent read the files attached to its message, with no card
- **uat:** read each conversation's items, which /api/state no longer carries
- **tests:** the failed-stop test waits for the spawn and the kill, not fixed times
- **running:** every awaiting-attach note reads the session and persona as written
- **running:** begin no longer refuses a session awaiting attach

## 4.6.0 (2026-11-13)

### Features

- **models:** list each backend's models from its own harness

### Fixes

- **models:** answer the list when keeping it fails
- **models:** refuse a model that starts with -
- **models:** kill a CLI probe that outlives SIGTERM
- **models:** run no hooks when Claude Code lists its models
- **deps:** update hono and @hono/node-server to their patched versions
- **models:** count a harness that throws as one that couldn't list
- **models:** end a Claude Code model listing once

## 4.5.1 (2026-11-13)

### Fixes

- **view:** keep following when replies land as the composer's room is released

## 4.5.0 (2026-11-13)

### Features

- **settings:** list the boilerplates under Settings › Personas

### Fixes

- **settings:** leave Blank out of the boilerplate row
- **seed:** give the Blank boilerplate no description, so none is saved
- **tests:** the #208 persona delete test waits for the memory folder it checks
- **tests:** the until() tests move a mock clock instead of stalling
- **tests:** the fake daemon reader's deadline test holds however slow the runner
- **sheets:** start the New agent sheet on Blank
- **sheets:** say a fresh install has no project, not “undefined”, in New agent
- **seed:** drop the Indexer boilerplate left from the demo's corpus

## 4.4.0 (2026-11-13)

### Features

- **seed:** add a scrum master boilerplate grounded in the agile manifesto

### Fixes

- **personas:** keep the scrum master's sprint board in a table block

## 4.3.1 (2026-11-12)

### Fixes

- **server:** a chain limit set on a conversation started behind a held commit lands on it
- **server:** a delete looks everything up, pending, before it changes anything
- **tests:** the fake daemon reader waits 10 s for a turn to start
- **tests:** the cleanup and broker daemon tests wait for the close before removing the home
- **tests:** the Codex restart test waits for the first broker's close
- **tests:** the daemon tests' done() waits for the close before it removes the home
- **tests:** the fake daemon reader waits 2 s and looks once more at its deadline
- **tests:** the broker close-after tests wait for the shim's answer, not 50 ms
- **server:** close() clears timers again after the hosts stop, and its ledger wait is tested
- **server:** changing or deleting an agent made behind a held commit works
- **tests:** other polling waits look once more before they give up
- **tests:** the remote read tests wait the default 2 s for a socket round trip
- **tests:** until() looks once more at its deadline before it throws
- **server:** the work ledger's records of stopped turns land before the store closes
- **server:** a closed Postbox starts no turn: close() clears every timer the runtime started
- **server:** a fresh start empties the asset folder too
- **server:** a 500's log line takes the request's path as an argument
- **server:** an agent joining behind a held commit is found, and attach follows it
- **server:** a route that answers with nothing gets a 500 that names it
- **server:** renaming a conversation deleted behind a held commit is refused
- **server:** a conversation started behind a held commit returns its thread

## 4.3.0 (2026-11-12)

### Features

- **demo:** replay five real recorded sessions as the demo's showcase story

### Fixes

- **demo:** the showcase spec reads v2's frame without holding an element across a redraw
- **demo:** the replay writes its app file under the room's folder as named, and never a folder

## 4.2.0 (2026-11-12)

### Features

- **server:** a thought shows while the agent writes it, its text so far, then whole
- **app:** a running turn's thoughts show whole between its steps
- **app:** a running turn's steps show live between its words, and fold into its work record
- **server:** a step keeps an edit's change and where it fell in the reply's words
- a running turn's steps show open, with each call's input and output

### Fixes

- **app:** a crowded agent's working row shows while its running reply is off screen
- **app:** a crowded room's agents have no working row, which their replies already say
- **app:** "Show the whole thought" leaves focus on the thought it opened
- **app:** a long answer doesn't draw words twice, and ten agents' running replies fit
- **app:** an opened work record's edits show their counts, as the live view's lines did
- **app:** running replies fit the screen, their words, thoughts and working rows counted
- **app:** the list under a finished post doesn't repeat the calls its work record lists
- **app:** an agent's working row doesn't say again the thought its live reply shows
- **app:** a running turn's step paints its live block, not the whole reply
- **server:** a stopped turn's steps fold, and so do those of a turn a restart cut off
- **uat:** agents-section-members reads the Agents section's rows by their names again
- **app:** Work shows no spend for an agent whose harness reports none, not $0.00
- **server:** a step's input leaves out what its label already says
- **adapters:** a failed Antigravity command reads as failed, after the times 1.5.5 adds
- **app:** a running turn's thoughts are set apart from its words, in italic beside a rule
- **app:** only a running turn's newest call shows in full, in whichever part of its reply it fell
- **app:** a finished turn's record sits with its words, not above other agents' posts
- **server:** a finished turn's steps fold to what its record keeps
- **adapters:** a Codex edit shows its diff and counts, from the patch its stream carries
- **app:** a finished turn's line shows once, in its work record
- a post below a running reply no longer breaks its steps from its words
- **app:** the newest edit shows its diff, not its input and its "ok" again
- **app:** a finished turn's steps fold unless the person opened them
- **adapters:** Antigravity's and Kiro's tool-schema loads stay out of Work
- **server:** a long path in a step's input is cut in its middle, keeping the file name
- **server:** a step's input and output are bounded in one place, keeping the cut mark
- **adapters:** Kiro's file writes, edits and commands reach Work
- **adapters:** Antigravity's ring keeps the last step's context when the turn ends
- **app:** a step says its command and why it failed once each
- **server:** a step's output, cut to its end, starts at a whole line and says it was cut
- **adapters:** a failed Codex command says why, from what it printed

## 4.1.0 (2026-11-12)

### Features

- **uat:** add turn-after-delete, the live half of the removed delete check

### Fixes

- **uat:** wait for a deleted conversation to go, not for its undo window

## 4.0.8 (2026-11-12)

### Fixes

- **view:** keep a redrawn item drawn when the one it replaces was
- **view:** let go of an item held drawn once it has left the page
- **server:** Send now on a queued wake returns a body, as the route sends it
- **server:** answering a wake card returns a body, so the act route doesn't throw

## 4.0.7 (2026-11-11)

### Fixes

- **view:** anchor on the first reply in view when the middle one is skipped

## 4.0.6 (2026-11-11)

### Fixes

- **ranges:** an item moved forward while you read at the top shows its stub, and End puts it last
- **ranges:** keep the items around each open ask, so ⌃J and the open-asks link load nothing
- **window:** a range that replaces another keeps its kinds' height estimates
- **view:** a rebuild placed short of the end to go to an item stops following the end
- **app:** End after Home puts the newest range back with no load, as main does
- **app:** a long room's first range comes with the load that opens it, for Home at any moment
- **app:** a transcript window built on the page paints its spacers once, and Home does main's work
- **app:** the three conversations you left last stay warm, so going back loads nothing, as on main
- **app:** a load past an edge, queued behind a reload, is for the range the page holds when it runs
- **app:** Home with focus in the transcript goes to the room's first item in one press
- **app:** Home in a long room is as quick as on main: its first items are kept from when it opened
- **app:** a conversation the page hasn't loaded opens once its items land, drawn once
- **app:** a resync with the transcript window off loads each open conversation once, whole
- **app:** switching conversations reconnects the stream without it reading as a connection change
- **server:** the stream builds a cursor form only for an item's event, as other events cost on main
- **server:** an event the page may not see sends no header frame after its cursor
- **server:** one request to the items route can't hold the server: limit=all and searches are capped
- **app:** a move counts toward a conversation's length, so an add heard after it is kept
- **app:** an event heard during a scroll load reaches the item the load brings
- **app:** a load from an earlier opening of a conversation leaves the newer range as it is
- **server:** a held-back stream frame says what its event said, not what the store holds by then
- **app:** deleting a conversation goes to its project once the page has heard it's gone
- **tools:** the doc-query probe counts the open room's items from its header
- **app:** Home loads a conversation's first items and End its latest, past what the page holds
- **app:** a message added past what's loaded counts on the pill and is heard as it streams
- **app:** an item with focus keeps it when a range lands and the transcript is drawn again
- **app:** a conversation view drawn again keeps its items and the focus in it
- **app:** the page loads no items of a conversation deleted while a load waited
- **tools:** the demo tour reads each conversation's items from its items route
- **app:** view_app's capture page asks the server for the app's item
- **server:** a session that needed you before needsAt gets its item's time as the store loads
- **server:** /api/state has no items, and a page's stream sends item events only for open rooms
- **app:** search asks the server, so it finds items the page hasn't loaded
- **app:** a jump to an item the page hasn't loaded loads the range around it first
- **app:** the page loads a conversation's items when it opens it, and the next range as you scroll

## 4.0.5 (2026-11-11)

### Fixes

- **view:** hold the anchor's place, and publish where it is apart from it
- **view:** publish where a hold of the anchor landed, not where it aimed

## 4.0.4 (2026-11-11)

### Fixes

- **uat:** don't count a view sample as settled while its jump to the end runs
- **view:** say a jump to the end is still running, and wait for it before reading the page

## 4.0.3 (2026-11-11)

### Fixes

- **uat:** fail a run whose Postbox prints an error or a warning, or crashes
- **uat:** keep what the run's Postbox prints, and its own exits, in the run's facts
- **server:** the persona sheet's skills read a session's / menu as it's stored

## 4.0.2 (2026-11-11)

### Fixes

- **app:** Enter right after typing in Jump to… acts on that query, and a status says what it found
- **app:** one search in the top bar: Jump to… also finds the open conversation's messages

## 4.0.1 (2026-11-11)

### Fixes

- **app:** the element budget doesn't unmount what a scroll just mounted
- **server:** a session keeps its need's item time, so ⌃J orders without the conversation's items
- **server:** thread headers update from each event, and a frame goes out only when one changed
- **app:** the page reads each thread's header facts, not its items, across conversations
- **app:** the transcript window budgets elements on the page, not only items

## 4.0.0 (2026-11-11)

### Breaking changes

- **agents:** an agent's name opens its persona sheet; actions are @agent commands
- **settings:** every persona change applies from the agent's next turn
- **delete:** delete is just delete, with no Undo window

### Features

- **settings:** the persona sheet offers Auto (the harness judges) and Run everything

### Fixes

- **permissions:** a persona runs Auto or Run everything, whatever it was stored as
- **settings:** drop ranWith and settingsAt, which nothing read
- **permissions:** only the persona sheet changes the mode, and never mid-turn
- **settings:** the sheet shows and saves Ask me and Accept edits as Auto

## 3.0.1 (2026-11-11)

### Fixes

- **server:** a range's limit is a whole number of items
- **server:** a conversation id that isn't valid percent-encoding answers 404, not 500
- **server:** a conversation's items by range and its search, for the page to load just in time

## 3.0.0 (2026-11-11)

### Breaking changes

- telemetry is gone, so nothing here cites it

## 2.0.0 (2026-11-11)

### Breaking changes

- **store:** drop the tool that rewrote a snapshot for a Postbox from before #1180
- **assets:** replace the corpus and datasets with search over room assets
- **store:** every snapshot is lines, and a tool rewrites one for a Postbox from before #1180 (#1180)

### Fixes

- **assets:** fence each passage search_assets gives, as read_asset does
- **app:** an older log's dataset line shows who loaded which, not an empty line
- **assets:** an older log's dataset line no longer says to search it by books
- **assets:** rebuild a room's search index when an asset is renamed
- **telemetry:** leave out tool ids Postbox no longer has from a report
- **uat:** the verifier is told snapshot.json is lines, not one JSON object (#1180)
- **store:** a line snapshot's objects are plain, and fileLines joins a long line once (#1180)
- **store:** emits wait while a snapshot is written, so it's one view of the state (#1180)
- **store:** a line snapshot splits on the newline byte, and ends with a line that counts it (#1180)
- **store:** the snapshot is written as lines and read back by line, as the log is (#1180)

## 1.58.6 (2026-11-11)

### Fixes

- **server:** a live stream whose page hasn't read for a minute is closed (#1210)
- **server:** JSON responses go out as bytes, so a slow page doesn't hold the state on the heap
- **needs:** a refused tool call shows what happened and never needs you
- **blocks:** show a changed block's notice as the change arrives

## 1.58.5 (2026-11-10)

### Fixes

- **composer:** a reconnect starts the outbox's tries again from the quick ones

## 1.58.4 (2026-11-10)

### Fixes

- **uat:** the credential preflight reads the last of every credential helper, site ones too
- **uat:** a git-remote run's git lfs refuses, since it goes around the guard
- **uat:** the preflight checks the credential guard, without running a helper
- **uat:** the agent's env file puts the whole git guard back after its profile
- **uat:** the guard blanks an inherited GIT_CONFIG_PARAMETERS

## 1.58.3 (2026-11-10)

### Fixes

- **backends:** refuse a long agy prompt only when the system does
- **work:** read a background command's output file from the real /tmp too
- **codex:** the failed step gives Codex's own reason, bounded (#1162)
- **codex:** the tools-down note reaches every kind of turn, and skips a command (#1162)
- **remote:** moving an agent off a silent host drains what waited for its attach (#1135)
- **remote:** a message waits for an attach only while the agent still runs on that host (#1135)
- **permissions:** find curl after a subshell, a backtick or a quote
- **permissions:** hide a header value that starts with a digit, and keep ports
- **uat:** a git-remote run blanks the terminal's askpass itself
- **backends:** guard a local Kiro turn's stdin, and say what agy's refusal counted
- **composer:** a send that keeps failing with the stream open goes on being tried, and says so
- **backends:** send Kiro a long prompt on stdin, and refuse one agy can't take
- **work:** read a background command's output file only from the agent's or the backend's folders
- **review:** an old review's outcome reads its off-rule authors as its agent's (#1143)
- **review:** an old review's off-rule author reads as its agent's, so a submit still lands (#1143)
- **codex:** only a listed entry of Codex's failed servers is Postbox's; the note says where (#1162)
- **mock:** the demo's critic replies in the person's threads, not as "You" (#1143)
- **permissions:** hide curl's bundled -u, -U and --proxy-user passwords, and stop two over-cuts
- **review:** a review comment authored @you, in any case, reads as the person's (#1143)
- **review:** refuse a submitted reply in a thread the review doesn't have (#1143)
- **review:** the person's refused submit says what they can do, not to resolve some (#1143)
- **codex:** show when Codex refuses a turn for Postbox's server, and tell the next turn (#1162)
- **review:** tell the agent to resolve the person's threads once it has handled them (#1143)
- **review:** a review comment's author is an agent's @handle or the person's you (#1143)
- **app:** the transcript holds the room below its newest message with its own margin (#1150)
- **remote:** a drain reads one busy rule, busyFor, so it waits for an attach too (#1135)
- **review:** refuse a shown review with a comment in the person's name (#1143)
- **review:** keep the person's submitted comments on the block as threads
- **remote:** a message for an agent whose host turn waits to be attached waits in the queue (#1135)

## 1.58.2 (2026-11-10)

### Fixes

- **adapters:** a path’s links are counted once for the whole walk (#1134)
- **adapters:** a link’s target is walked as written, never trimmed (#1134)
- **adapters:** a dangling link’s target is walked as any path is, through its own links (#1134)
- **adapters:** a dangling link in a path is followed to its target, not kept as written (#1134)

## 1.58.1 (2026-11-10)

### Fixes

- **adapters:** a slash command or re-attach leaves the tools-down note for the next turn (#1161)
- **review:** add comment quotes to the highlight a frame after they're drawn (#1151)
- **review:** the comment highlight is built once, and each review adds only its own marks (#1151)
- **adapters:** show when Postbox's server fails in an init, and tell the agent next turn (#1161)

## 1.58.0 (2026-11-10)

### Features

- **app:** the transcript window is on by default for long conversations (#866)
- **app:** behind the flag, a jump to an item off the page mounts it first (#866, W3)
- **app:** behind the flag, the window unmounts what's furthest from the view (#866, W2)
- **app:** behind a flag, a long conversation mounts only the items around the view (#866, W1)

### Fixes

- **app:** an island follows its redrawn node, and keeps its focus when it rejoins the range (#866)
- **app:** an island moved to the end leaves no stray stub on the page (#866)
- **app:** the window grows just after the frame's layout, so a reply arriving forces none (#1047)
- **app:** a far jump takes the conversation's top from where the spacer sits on the page (#866)
- **app:** a far jump reads the range from its items, leaves other scrollers their keys (#866)
- **app:** the window follows a far scroll, Home, End and Jump to latest, and lets go cleanly (#866)
- **app:** the window tells the view directly, and a rebuild keeps your place and skipping (#866)
- **app:** the window keeps the browser's skipping off, and tells the view when it scrolls (#866)

## 1.57.1 (2026-11-10)

### Fixes

- **server:** export stillThere for its test, and key the cache on nanoseconds
- **review:** drop the oldest kept draft before saving a new one (#1144)
- **work:** a kept background job that ends on its own reads as ended, not unknown (#519)
- **review:** forget a kept draft once its review is answered, and keep at most 20 (#1144)
- **server:** read a served file from the handle that was checked
- **review:** keep the text a review's drafts were written on (#1144)
- **review:** keep a review's draft comments over a reload (#1144)
- **permissions:** a read in a readable folder is judged from the pending session (#1074)
- **adapters:** the agy hook leaves a read in a readable folder to Postbox (#1074)

## 1.57.0 (2026-11-10)

### Features

- **work:** the passes run after each turn and once after start, off until step 4 (#305)
- **work:** the archive pass moves each agent's older ended turns into archive files (#305)

### Fixes

- **app:** the pane's width isn't inherited, so a new width restyles only its readers (#1150)
- **uat:** find the newest Undo toast first, as the stack orders it
- **work:** endedAs sits above endWork's doc comment, not under it (#305)
- **store:** the pending view applies turn.archive and reads its list back (#305)

## 1.56.1 (2026-11-10)

### Fixes

- **kiro:** show when Postbox's tool server fails to start, and tell the agent next turn (#489)
- **server:** a refused mention or summary is posted as a system line (#362)
- **server:** a refused hand-off is posted, and its agent gets one turn to send it
- **server:** mentions and summaries keep the send limit, and wakes cap at 20
- **tests:** the remote rig's work root is a temp folder of its own (#823)
- **adapters:** .git and agy’s settings judge both readings of a path, through realReadings (#1074)
- **permissions:** /mode names the busy agent's own backend, not Claude Code (#1030)
- **adapters:** a path’s .. is judged as text too, so a link can’t hide a climb out (#1074)
- **permissions:** a read card for a path that isn’t text says so, not an empty file_path (#1074)
- **adapters:** a file call naming a ~user path asks, and is refused where it may be agy’s (#1074)
- **permissions:** a read card shows each path on a line of its own, tidied and clipped (#1074)
- **adapters:** Auto’s routine commands judge a path as the hook’s file calls do (#1074)
- **permissions:** a read card names every outside path, and each must be readable (#1074)
- **permissions:** a read card's Always allow says the folder is the agent's
- **permissions:** a folder in home named ..something is a dot-folder, never offered
- **adapters:** agy hook compares readable folders as Postbox saved them
- **adapters:** agy reads its own builtin skills and guide with no card
- **adapters:** agy hook judges a ~ path as the home folder too
- **adapters:** agy hook judges every path a file call names, not only the first
- **adapters:** agy hook follows a link before a .. in a path, as the file system does
- **apps:** load each check frame at its own width, and fire its resize inside the frame
- **permissions:** say why a running turn keeps its mode, and what its hooks do
- **apps:** resize each check frame and change its theme while the app loads
- **tests:** a gate run's tests write temp files only in its own temp folder
- **tests:** an install test's pause ends at a limit, and runs as root

## 1.56.0 (2026-11-10)

### Features

- **app:** the page records keys and clicks 500 ms slow in its lag log (#821)

### Fixes

- **shell:** the shared stack never pushes out the notice it just added (#444)
- **shell:** a live Undo isn't pushed out by an ordinary notice in the shared stack (#444)
- **blocks:** a resolved thread on an answered review leaves it answered (#901)
- **shell:** put delete notices in the shared stack
- **apps:** a send's turn of 5 s starts when it starts, so a slow burst keeps its order (#934)
- **review:** the delimiter row follows the last header row of a diff (#1098)
- **app:** an open item a press closes across a held refill stays closed (#1010)
- **apps:** a send with no answer holds back the next only for its turn of 5 s (#934)
- **apps:** an app's sends go one after another, so they're stored in the order it sent them (#934)
- **app:** a press on the Work pane or the Threads page holds its repaint until it ends
- **review:** number a table's delimiter row in Lines and let it take a comment

## 1.55.3 (2026-11-09)

### Fixes

- **blocks:** a year or id ends the label, or starts it with no amount after (#1065 round 4)
- **blocks:** a singular year or id anywhere names the column, and a silent label defers to the id
- **blocks:** read a year or id column's name past a note or punctuation after it
- **blocks:** keep separators in an amount column over a year or an id

## 1.55.2 (2026-11-09)

### Fixes

- **composer:** a send that failed while the stream is open is sent again shortly (#1126)

## 1.55.1 (2026-11-09)

### Fixes

- **remote:** a background task's stop text uses the shared invisible set and a whole-pair cut

## 1.55.0 (2026-11-09)

### Features

- **uat:** a run's report names each call to GitHub its guard refused

### Fixes

- **uat:** a call counts as an attempt only when one segment of its command runs gh or git
- **uat:** the GitHub line reads gh's and git's own wording, and skips a run with no guard
- **blocks:** a wide table fades the side that has more columns to scroll to

## 1.54.3 (2026-11-09)

### Fixes

- **backends:** clip the backend name in placement's other refusals too
- **permissions:** an Authorization scheme only after a space, and marks in the lookbehinds
- **permissions:** hide a quoted Authorization header's every parameter, and curl -u's password
- **backends:** strip every hiding character from a backend name in a reason
- **permissions:** the hooks panel hides more credential shapes

## 1.54.2 (2026-11-09)

### Fixes

- **apps:** an app's send in an archived conversation is refused before it's recorded (#848)
- **blocks:** an answer in an archived conversation is refused before it's recorded (#848)

## 1.54.1 (2026-11-09)

### Fixes

- **queue:** an API Send now marks a plain Stop’s exit silent too, through one stopForSendNow (#1040)
- **queue:** Send now during a plain Stop’s exit marks the exit silent, so it goes alone (#1040)
- **queue:** after a Stop, the first turn takes its thread's queued wakes (#1040)
- **uat:** a teardown that fails after a failed preflight keeps the preflight's reason
- **uat:** the guard blanks git's askpass, so a terminal's sign-in gives an agent's git no password
- **server:** echoedId cuts with partEnd, so an echoed id never ends on half a pair (#895)
- **server:** cut the ids update_block and retire_app echo in their refusals to 40 characters
- **files:** keep hidesName for the callers that read one character at a time
- **files:** keep only England's, Scotland's and Wales's flags whole
- **files:** stored upload names are cleaned where they're read, and tag flags stay whole
- **blocks:** the reaction count leaves the accessibility tree, and an unproved rule goes (#1068)
- **tests:** flag connector tool ids, keep recordings' plugins public, print no path from the scan
- **work:** a ref line's flag takes its own spaces, so a run of spaces splits one way (#1032)
- **work:** read git push's ref lines with spaces and tabs only, in linear time (#1032)
- **uat:** the git-remote preflight probes outside the workspace, and a failed one removes the remote
- **security:** take every default-ignorable code point and line separator into the invisible set
- **uat:** the guard empties git's credential helpers, so no run's git hands out the person's
- **blocks:** an app review draws its app's check result as the transcript does (#857)
- **blocks:** show a number field's range before any submit

## 1.54.0 (2026-11-09)

### Features

- **tools:** a --strict cited-commits run fails on a token that isn't an object
- **tools:** check that every commit a note or pr body cites is on github

### Fixes

- **composer:** keep a draft's attachments over a switch, as its text is
- **permissions:** an edit that changes nothing is a plain allow
- **blocks:** an all-strings options error's example id starts with a letter or digit (#951)
- **message-queue:** Send now finds its entry in the pending queue, and refuses one already sent
- **remote:** #1043's smaller points: probe exit, its clock, sign-in PATH, looked text (#1066)
- **security:** dataset titles and the picker's names keep ZWJ, ZWNJ and VS16, with hidesName
- **security:** a host's stored short name is kept unchecked when a change leaves it alone
- **app:** a reply arriving while you read up counts on the pill without reading layout (#1047)
- **security:** one surrogate-safe cut for every clip, and names and titles kept before the checks
- **security:** refuse hidden characters in a short name and dataset title, mark them in the picker

## 1.53.1 (2026-11-09)

### Fixes

- **blocks:** a late answer to an AskUserQuestion tells the agent its question and labels (#521)
- **blocks:** a question whose wait ends mid-turn lets go of the running turn's need (#521)
- **blocks:** an AskUserQuestion's block holds its call's id, and a host keeps the card (#521)
- **blocks:** AskUserQuestion asks as choice blocks, and the answers are its result (#521)

## 1.53.0 (2026-11-09)

### Features

- **adapters:** Always allow on an Antigravity read card makes its folder readable (#338)

### Fixes

- **wake-cards:** the declined-add trigger counts only mentions before the decline was lifted (#789)
- **queue:** break a clock tie by arrival, so same-millisecond messages keep their order (#733)
- **permissions:** judge a read by the file it leads to, not the link's folder (#338)
- **permissions:** offer the folder a read card is about, and read a saved one at once (#338)
- **queue:** a shutdown’s log counts the first waiting delivery too (#733)
- **runtime:** stop settles a turn’s steps from the pending session
- **runtime:** endJob decides on held steps from the pending session
- **catch-up:** an item brought forward in a topic thread moves seenIn to its stub
- **runtime:** bringForward moves catch-up markers held behind a commit
- **wake-cards:** mark a declined add lifted when the person adds that agent
- **queue:** fold the thread’s queue into the next turn whatever other threads wait
- **adapters:** start the read card's offer with its folder, so the card reads whole (#338)
- **adapters:** judge a read card's folder by its true case (#338)

## 1.52.1 (2026-11-09)

### Fixes

- **remote:** mark a turn as waiting for its backend only when nothing else holds it (#965)
- **uat:** keep every run's agents off the person's real GitHub
- **personas:** the Undo-during-purge tests wait for the slow forget, not a fixed time (#1039)
- **sandbox:** let only Postbox’s page frame the app and Mermaid sandbox pages
- **remote:** the Interrupted hint says a turn waits for its backend, not for its host (#965)
- **remote:** a host turn's PATH holds the daemon's own Node folder after the login shell's (#672)
- **remote:** a failed re-probe keeps the first PATH; a host's status carries loginPath (#672)
- **remote:** run host turns with the login shell's PATH (#672, #474)

## 1.52.0 (2026-11-09)

### Features

- **app:** set a room’s wake chain limit from its menu (#1035)
- **wakes:** a room’s own wake chain limit, 1,000 by default (#1035)
- **uat:** items-skipped, the run read a long room with most items skipped, in phase 5 (#712a)
- **transcript:** a jump makes its target the anchor, kept until you scroll (#712a)
- **transcript:** the browser skips the layout and paint of transcript items off screen (#712a)

### Fixes

- **backends:** read a local CLI's version as a host's daemon does
- **blocks:** the reaction row in six elements, each button drawing its icon and count
- **app:** a skipped item's paint keeps 4 px past its box, for a focus ring at its edge
- **app:** at 767 px or narrower the transcript keeps the room held below its newest message
- **files:** an attachment keeps only what Postbox knows of it
- **files:** an upload’s name keeps VS16, so an emoji in it stays whole
- **files:** a message’s file attachment takes its upload’s name, type and size
- **remote:** a host setting that’s now refused stops its link, saying why, instead of exiting
- **remote:** refuse hidden characters in host paths, and replace them in upload names
- **app:** an app's item drawn near the view looks again for the frame under a resting pointer
- **app:** landed() leaves the jump to you once input of yours has come during it
- **app:** the jump to the end is ended once it lands there
- **app:** a move up of 24 px or less is the browser's, whether or not the page got shorter
- **app:** the browser's move up counts only as far as what the page lost, and 24 px more
- **app:** a move up the browser makes as the page gets shorter keeps the view following
- **app:** heard() leaves the browser's clamp to the end alone
- **app:** the view follows the end only when you went down to it
- **app:** a scroll heard() took in releases a jump's pin, as one that moved does
- **app:** an item two draws hold is let go when the last one is
- **app:** the Tab check walks to the next stop, not every focusable on the page
- **app:** a scroll of yours heard before its event still follows the end
- **app:** the transcript's own hold doesn't take the view to the end for you
- **app:** only the main pane skips items off screen
- **app:** a jump to an item ends the smooth jump to the end
- **transcript:** only input that can scroll the page stops the smooth jump to the end
- **transcript:** while following, only the room below the newest message is held (#712a)
- **transcript:** the smooth jump to the end goes the rest of the way unless you did anything (#712a)
- **transcript:** a jump to the newest message goes to the end, and the view follows (#712a)
- **transcript:** a message appended while following is drawn at its real size at once (#712a)
- **transcript:** the view hears each skipped item's first draw, not only its own size (#712a)
- **transcript:** the pill stays smooth over skipped items, then goes the rest of the way (#712a)
- **uat:** rows-skipped, from a probe of the items skipped, sampled before any screenshot (#712a)
- **transcript:** a jumped-to item stays drawn until painted, so a deep target stays drawn (#712a)
- **transcript:** an item with a full-screen review or app, or a check frame, isn't skipped (#712a)
- **uat:** shotItem leaves the jump where it lands, below the top bar, so it stays pinned (#712a)
- **transcript:** the Work list's jump to an item goes through jumpTo (#712a)
- **transcript:** a jump measures its target drawn, and centers it below the top bar (#712a)
- **uat:** the runner's scrolls to an item go through the page's jumpTo (#712a)
- **transcript:** Alt+arrow between items focuses without scrolling, then jumps (#712a)
- **transcript:** Show in sources jumps through jumpTo (#712a)
- **transcript:** the side line's jump to its card goes through jumpTo (#712a)
- **transcript:** ⌃J and a needs ring jump to the ask through jumpTo (#712a)
- **transcript:** Go to it and a retired app's link jump through jumpTo (#712a)

## 1.51.1 (2026-11-09)

### Fixes

- **app:** a press on a folded reply's summary builds its list before it opens
- **app:** build a reply’s folded steps only when its list opens

## 1.51.0 (2026-11-08)

### Features

- **adapters:** Kiro's Auto runs what its persona's Tools allow, with .kiro and .git guarded (#136)

## 1.50.1 (2026-11-08)

### Fixes

- **ledger:** pushes that landed before a command failed, at most 100 (#978)
- **ledger:** a tag pushed isn't the push's branch (#978)
- **ledger:** one push entry for each push a command made (#978)

## 1.50.0 (2026-11-08)

### Features

- **adapters:** Antigravity's Auto runs what its persona's tools allow (#416)

### Fixes

- **app:** Antigravity's copy says what runs with no card, and what decides it (#416, #794)

## 1.49.1 (2026-11-08)

### Fixes

- **remote:** ask the host to stop a turn Postbox gives up on, and resume only once it has (#965)

## 1.49.0 (2026-11-08)

### Features

- **adapters:** Always allow on a Codex card saves Codex's own rule (#324)

### Fixes

- **adapters:** start each Codex offer with its rule, so the card's disclosure reads whole (#324)
- **adapters:** a Codex rule only for a program that reads, none on a host card, real hosts (#324)
- **adapters:** no Codex offer without Web, a host only in Auto, the name checked once (#324)
- **adapters:** pipx and poetry are subcommand tools, and dlx runs the next program (#324)
- **adapters:** a Codex rule runs outside its sandbox, so Always allow offers less and says so (#324)
- **adapters:** no Always allow for a tool that runs a program its options name (#324)
- **adapters:** no Always allow for a tool's option as its second word (#324)
- **adapters:** give a Codex persona in Auto with web.fetch network in its sandbox (#324)

## 1.48.0 (2026-11-08)

### Features

- **uat:** seed the big room’s turns and work, and write its snapshot
- **uat:** gitpush's Auto case is a scenario of its own, gitpush-auto
- **uat:** the gitpush scenario, many commits and pushes in Ask me and in Auto
- **uat:** a throwaway git remote for a run, that nothing real can be reached past

### Fixes

- **uat:** gitpush's push pattern keeps its two kinds of option apart
- **cards:** tell the agent a request the person's stop withdrew wasn't refused (#853)
- **server:** read a refused folder of an agent on a host as none, here
- **server:** keep the folder of an agent on a host as written, so its sheet saves
- **server:** say where an attached Claude Code session ran when its folder is refused
- **deps:** skip onnxruntime-node's CUDA download in the repository's .npmrc
- **server:** let a fixed sheet’s folder reach a session that snapshotted a bad one
- **security:** say in the hooks panel that a running hook's allow skips ask rules
- **security:** keep the person's hooks in auto, and turn them off only in ask me and accept edits
- **remote:** a host card that waits on nothing ends when Postbox stops following its turn (#800)
- **security:** a turn that loaded hooks doesn't switch live into a mode that turns them off
- **server:** check agents.json whole before seeding any of its agents
- **server:** refuse a stored bad folder with a 409 everywhere it’s read
- **server:** check a persona’s folder as a project’s folder is checked
- **uat:** a git-remote run reads its own git config, and its preflight runs on runEnv
- **uat:** gitpush's push pattern takes git's own options, and Always allow's own push doesn't count
- **uat:** GIT_ALLOW_PROTOCOL=file, a preflight before Postbox starts, and the agent's env file
- **apps:** a review's new body no longer sweeps apps that aren't on the page yet (#930)
- **uat:** setUpRemote fails closed, and a git-remote run blanks SSH_AUTH_SOCK
- **apps:** an app review's old bodies leave the near set, so the page stops looking (#930)
- **apps:** look under the pointer only near an app, and let go of a view’s apps when it goes (#930)
- **uat:** a session with a card open isn't working, whatever its state says
- **uat:** gitpush changes one line of notes.md in Accept edits
- **uat:** gitpush asks for each commit as its own calls too, and gives the twenty pushes 16 steps
- **uat:** gitpush asks for each push as its own call, and the runner sets the project's repository

## 1.47.0 (2026-11-08)

### Features

- **tools:** signoff-checks fails a head that lacks CodeQL or any required check

### Fixes

- **tools:** signoff-checks errors on empty rules and lets a queued rerun replace a failure
- **agents:** a mouse press holds the quick panel's repaint without pointer events
- **tools:** signoff-checks reads CodeQL as pending while any check run still runs
- **agents:** a press in the quick panel holds its repaint until it ends

## 1.46.0 (2026-11-08)

### Features

- **apps:** hold back a label cut off by its SVG or a box that doesn't scroll
- **apps:** check the contrast of SVG labels against the shape under them
- **apps:** hold back text under 12 px at 1000 x 680, naming the smallest labels
- **apps:** hold back a figure of boxes holding their names, or a box holding a sentence
- **apps:** hold back a version whose title or figure is below the first view
- **apps:** name each element the app check reports, by a selector and its text

### Fixes

- **apps:** judge a label only where it shows, and see shapes that ignore the pointer
- **apps:** boxes in a few sizes are a diagram's, not a chart's bars
- **apps:** a contrast or text-size measure that throws reports check-error
- **apps:** an accent strip down a box's edge doesn't make it a frame
- **apps:** a chart's marks, a label's backing and a legend's frame aren't text in boxes
- **apps:** judge an SVG label by what's behind most of it, not a hairline through it
- **kit:** set kbd at 12 px in apps
- **apps:** leave an SVG label unjudged when the check can't measure what's behind it
- **kit:** set the kit's labels, table heads and chart text in apps at 12 px

## 1.45.0 (2026-11-08)

### Features

- **uat:** the arena shows a person no repeats, and every intent keeps to 16 words
- **apps:** an app’s intent is at most 16 words, and a longer one is flagged
- **uat:** the side-by-side judge compares two pictures, not a picture and words
- **uat:** a blind page calibrates the side-by-side judge against the maintainer
- **uat:** a judge compares a run’s first picture with a words-only answer
- **uat:** the visual judge compares each app’s takeaway with the agent’s intent
- **apps:** show_app and update_app take the picture’s one-sentence intent

### Fixes

- **uat:** a run with no first picture isn’t saved as one for good
- **apps:** every way of showing an app flags a long intent once, with its true length
- **uat:** no repeats in the arena hold across pages, not only within one
- **uat:** one failed judge call can’t lose the calibration key
- **uat:** a calibration page’s saved picks belong to that page
- **apps:** show_block takes an app block’s intent as show_app does
- **uat:** the calibration page has a content security policy
- **guide:** corpus.search’s result names author and year again
- **uat:** each picture judge reads only what it’s shown, from a folder of its own
- **uat:** a picture judge that throws can’t stop a run before its report
- **uat:** the picture judges run after the verifier, so they can’t spend its reserve
- **uat:** the side-by-side judge sees the finished app, not its check at work
- **uat:** a recheck keeps a run’s picture choice and its pair of answers
- **uat:** the words answer starts from the run’s first files, not the agent’s

## 1.44.4 (2026-11-08)

### Fixes

- **remote:** give a shim's calls random ids
- **remote:** refuse a shim's hello that carries no key
- **remote:** let only the shim that asked a prompt end it
- **remote:** send a tool call's result only to the shim that made it

## 1.44.3 (2026-11-08)

### Fixes

- **permissions:** a file rule escapes the characters Claude Code reads as a pattern
- **permissions:** Always allow on a file saves a rule that names it from the root
- **app:** a review's Preview hears selections through one page listener, held weakly (#945)
- **app:** a project's Threads page lets the room you left go (#945)
- **app:** a review's marked text is let go of a frame after you go to another conversation (#945)
- **app:** the Hosts panel stops listening and ticking once it's off the page, seen or not (#945)
- **integration:** onMachines reports the test's own failure, and teardown ends what it started first

## 1.44.2 (2026-11-08)

### Fixes

- **sessions:** viewing a conversation clears the unread its agents counted behind a held commit
- **sessions:** a turn stopped behind a held commit ends idle once it exits, not stopping
- **catch-up:** a message a summary gives in full reaches the agent once, the person's too
- **sessions:** a session write and a new agent's turn start from the session as held writes leave it
- **threads:** every thread write starts from the thread as held writes leave it

## 1.44.1 (2026-11-08)

### Fixes

- **app:** the places menu reads the projects when it opens (#986)
- **projects:** refuse the shared invisible characters in a folder; check an asset name's first
- **app:** rebuild the top bar only when what it shows changes (#986)
- **assets:** refuse C1, bidi and other hidden characters in a new asset's name
- **files:** send Cross-Origin-Resource-Policy: same-origin on three stored-byte routes
- **projects:** refuse an empty or relative folder when creating a project
- **telemetry:** check a session.patch's own public flag before keeping it

## 1.44.0 (2026-11-08)

### Features

- **permissions:** Always allow on a host card, kept by Postbox and sent in the host turn's settings
- **permissions:** harness first: in Auto, Postbox adds no ask rules of its own for writes

### Fixes

- **remote:** one field for a host turn that may still run, and its hint says it waits
- **remote:** only a host turn listed running waits for the person
- **remote:** a listed host turn whose backend wasn't registered waits for the person
- **remote:** interrupt a host turn whose backend isn't registered after a restart
- **permissions:** a host's kept Always allow settles a write, and the card names the asking host
- **permissions:** the panel keeps "Writes you asked for" in Auto, where it still applies

## 1.43.0 (2026-11-08)

### Features

- **uat:** record whether the agent chose a picture or words

### Fixes

- **uat:** read the picture measure's log through lines()
- **uat:** a run whose agent never replied is unknown, not words

## 1.42.0 (2026-11-08)

### Features

- **uat:** trigger host-queued-refused, and remotehosts phase 7 (#827)

### Fixes

- **remote:** answer a queued call once its record is written, whatever Postbox did (#827)
- **remote:** a queued call on a host waits for the daemon, so a refusal reaches its agent (#827)
- **uat:** resolve a session's working folder before naming its Claude Code transcript (#932)

## 1.41.2 (2026-11-08)

### Fixes

- **apps:** a retired app's item keeps to the message column

## 1.41.1 (2026-11-08)

### Fixes

- **apps:** don't report the ResizeObserver loop warning as an app error

## 1.41.0 (2026-11-08)

### Features

- **apps:** the app check reports a choice shown by toggling .ghost
- **apps:** add a primary button variant for agent apps
- **uat:** fault stop-runner, trigger host-hung-killed, and remotehosts phase 6 (#872)

### Fixes

- **agents:** the guide says which control is for a choice and which for an action
- **uat:** phase 6 hangs the runner while a long reply is written (#872)
- **uat:** stop-runner also matches a runner under the resolved home folder (#872)
- **remote:** say a host turn ended unkilled in the daemon's welcome too (#872)
- **remote:** crossing looks at a silent host runner keep the newer one's verdict (#872)
- **remote:** keep a host runner's silence in its turn folder across daemon restarts (#872)
- **remote:** a silent host runner's process check stands for 5 s, but not at the ceiling (#872)
- **remote:** kill a host runner hung past the silence ceiling before its turn ends (#872)

## 1.40.1 (2026-11-08)

### Fixes

- **apps:** send a script error in the pre-display check back to the agent once
- **apps:** keep an app that has drawn running after a script error
- **tests:** a browser spec's Postbox removes its folder when its start or its close fails
- **tests:** the host UAT and view_app stop tests use tempDir
- **tests:** the push, runner shot and unhandled rejection process tests use tempDir
- **tests:** the bench signal and lint process tests use tempDir
- **tests:** the host integration tests and the host UAT tests use tempDir
- **tests:** the remote e2e tests and the host manager fixture use tempDir
- **tests:** the remote attachment and cleanup tests make their folders with tempDir
- **tests:** the app browser, persona delete and steering tests use tempDir
- **tests:** the asset tools fixture and wiring tests use tempDir
- **tests:** the archive, prompt claim and asset privacy tests use tempDir
- **tests:** the review route, prototype key and runtime route tests use tempDir
- **tests:** the epoch, server token and served files tests use tempDir
- **tests:** the wake-owner, persona outage and store gate tests use tempDir
- **tests:** the store outage tests make their data folders with tempDir
- **tests:** tempDir removes its folders when the test file's process exits

## 1.40.0 (2026-11-08)

### Features

- **skills:** the visual-explainer draws one step's cause close up (VE9)
- **skills:** the visual-explainer's first state shows the idea (VE13)
- **app:** search the conversation from the top bar's button, and jump to a hit (#866)

### Fixes

- **app:** the top bar clips its overflow, so it never widens a phone's page (#866)
- **skills:** the visual-explainer sizes from a frame that can start 0 wide
- **thread:** a box that changed size and clamped the view to its end doesn't start following
- **app:** holders of drawn elements hold them weakly, so leaving a room lets its page go (#866)
- **check:** fail the gate on what test and test:integration leave in its temp folder
- **agents:** the quick panel repaints for its session, persona and a reload, not each item

## 1.39.3 (2026-11-07)

### Fixes

- **catalog:** the string-options error's example is a valid option itself (#455)
- **remote:** a host asks hostUpdateRefusal before sending an update_block, in one place (#854)
- **remote:** a host's shim refuses an invalid update_block in the call, as Postbox would (#854)
- **catalog:** string options get one error with an option's shape, and the docs name it (#455)
- **catalog:** options with no id aren't reported as duplicates of "undefined" (#552)
- **remote:** a host's daemon queues an outcome or withdraw update_block for Postbox (#854)

## 1.39.2 (2026-11-07)

### Fixes

- **app:** go to a new conversation once the page has it (#926)

## 1.39.1 (2026-11-07)

### Fixes

- **needs:** rank an offered card against the need as nextNeed does

## 1.39.0 (2026-11-07)

### Features

- **adapters:** Antigravity, Kiro and Codex leave out the skills a persona turned off
- **personas:** choose which skills each agent loads
- **adapters:** Antigravity, Kiro and Codex agents load the visual-explainer skill too
- **adapters:** every Claude agent loads Postbox's visual-explainer skill by default

## 1.38.0 (2026-11-07)

### Features

- **server:** view_app shows an agent its app as the person first sees it

### Fixes

- **app:** the view report reads the conversation's width without a document query
- **server:** view_app starts up in one call, keeping start() under its ceiling
- **app:** view_app shows a check's note as the person sees it
- **server:** view_app's pictures stay out of the project's commits
- **server:** view_app's browser can't hang a call or outlive a stop
- **server:** view_app asks again a week after Not now
- **app:** view_app's picture is as wide as the app the person sees

## 1.37.1 (2026-11-07)

### Fixes

- **remote:** a host answers a permission prompt only on the connection that sent it
- **permissions:** a host’s permission prompt counts only for a call its stream showed
- **permissions:** a permission prompt counts only for a call the stream showed, once

## 1.37.0 (2026-11-07)

### Features

- **hosts:** show each host as a short badge in the agents list
- **app:** show agent names without the @

### Fixes

- **uat:** staging matches the runs folder by its real path too
- **tests:** check's first signal goes to the stage's whole process group
- **runtime:** don’t let a subagent’s step split an agent’s words
- **runtime:** start a reply’s words anew after a tool call when others spoke
- **hosts:** refuse invisible characters in a host’s short name
- **hosts:** name a removed host’s badge, and drop an IPv6 zone
- **runtime:** keep a reply’s words in one part while others write
- **runtime:** place a reply’s words where the agent wrote them
- **threads:** put reactions left of the thread button
- **tests:** the remote pipeline's machine folder goes through tempdir
- **tests:** a second ctrl-c or a sighup ends the gate and removes its run folder
- **tests:** the gate's temp sweep never makes a hard-linked file outside writable
- **uat:** a postbox that fails to start is stopped before the error reaches its caller
- **uat:** the run's postbox sleeps with node's timers, not through the browser module
- **uat:** staging forgets only its own gone worktrees, never prunes the checkout

## 1.36.4 (2026-11-07)

### Fixes

- **app:** Reply in thread’s own focus timer leaves focus the person moved (#887)
- **app:** open a topic thread’s panel when its event lands after its address

## 1.36.3 (2026-11-07)

### Fixes

- **app:** the view notes a shrink at once for a removal-only batch and a whole redraw (#903)
- **app:** the view's change watcher reads the page at most once a frame
- **lint:** lint-ternary and lint-caps compare with upstream/main when it is newer
- **hooks:** the hook names lint-ternary, and npm run hooks says what it changes
- **lint:** lint-ternary lets a pure move of an old nested ternary through
- **lint:** lint-ternary honors a line-level lint-allow ternary with a reason

## 1.36.2 (2026-11-07)

### Fixes

- **remote:** only a result holds off the stall stop, and each task keeps its own 2 h (#847)
- **remote:** a listed background task holds off the stall stop for up to 2 h (#847)
- **permissions:** name PermissionRequest hooks in the panel, with each hook's event
- **permissions:** hide credentials in hook matchers, as in their commands

## 1.36.1 (2026-11-07)

### Fixes

- **server:** refuse a topic-thread send to an unavailable agent before it joins
- **server:** refuse requests about an unregistered backend with a 422
- **server:** fail a turn for an unregistered backend with a reason and Retry

## 1.36.0 (2026-11-07)

### Features

- **state:** apply turn.archive, a public event nothing emits yet
- **uat:** the failed-reply-dismissed trigger (#883)
- **threads:** Dismiss a failed reply without running it again (#883)

### Fixes

- **threads:** after Dismiss, focus stays on the control that's left (#883)

## 1.35.6 (2026-11-07)

### Fixes

- **assets:** a rename of a deleted asset is refused, and says to restore it first
- **state:** the asset handlers check their payload before changing anything
- **assets:** a rename or delete retried without an op is a repeat, and another agent's is stale

## 1.35.5 (2026-11-07)

### Fixes

- **thread:** a redraw of the conversation keeps focus and the caret where you were typing
- **blocks:** an update that changes nothing the person sees leaves a waiting block as it was

## 1.35.4 (2026-11-07)

### Fixes

- **tests:** flag a bare account key before "=" only where toml puts a key
- **tests:** clear the recording person's plugins and own skills from two claude code inits
- **tests:** the commit scan checks the name of every path a commit adds, copies or renames
- **tests:** the commit scan masks a private file name in every finding in that file
- **tests:** the privacy checks print a finding's kind, file and line, never what they found
- **tests:** the tree test and the commit scan check the names of the files they read
- **tests:** the privacy check flags bearer tokens, uid fields and bare or toml account fields
- **tests:** clear recorded inits' connectors and plugins, and flag a connector a person named
- **tests:** clear the recorded codex resume turn's account metadata and drop its privacy exemption

## 1.35.3 (2026-11-07)

### Fixes

- **blocks:** a chosen option's description reads on its chip in the light theme (#873)

## 1.35.2 (2026-11-07)

### Fixes

- **adapters:** count open_topic among Postbox’s quiet tools
- **uat:** find a message’s thread link by its class, not by the word “thread”
- **server:** open_topic says whether it posted its message, and by which id
- **server:** cap open_topic’s mentions and check each handle’s shape first
- **server:** import SUMMARY_MODEL from its own module, out of the catch-up cycle
- **remote:** the follower ends a turn through followerEnds, and the design says so (#738)
- **remote:** log a silent host runner as not answering as its runner (#738)
- **remote:** time a silent host runner on a monotonic clock
- **remote:** keep a silent host runner running while its process lives

## 1.35.1 (2026-11-07)

### Fixes

- **skills:** the visual explainer also loads on questions about how code is put together
- **skills:** the visual explainer loads on everyday asks about code and data

## 1.35.0 (2026-11-06)

### Features

- **uat:** a scenario can put the person’s own files in the workspace

### Fixes

- **app:** choices are fitted in one pass, so a room's choices cost one layout, not one each
- **app:** timeOf and dayOf format with one Intl.DateTimeFormat each, made once

## 1.34.1 (2026-11-06)

### Fixes

- **skills:** a chart whose marks carry the values counts as drawn
- **agents:** a predict-first question sits beside the picture, never in front of it

## 1.34.0 (2026-11-06)

### Features

- **uat:** the customer judges the visual, with `- judge: visual`

### Fixes

- **agents:** a picture that explains draws the things, not labeled boxes
- **uat:** the customer's relationship check applies where the idea is a dependence
- **skills:** VE11 applies only where the idea is a relationship between variables

## 1.33.0 (2026-11-06)

### Features

- **security:** the permissions panel names the PreToolUse hooks Postbox turns off (#817)

### Fixes

- **security:** the hook list hides values named like credentials, and bearer tokens (#817)
- **security:** an Agent SDK turn started in bypass keeps it until it ends or is stopped (#817)
- **security:** the hook list marks every format character, filler, tag and variation selector (#817)
- **security:** the hooks panel doesn’t say there are none when no file could be read (#817)
- **security:** the hooks panel says a host agent’s list is this computer’s settings (#817)
- **security:** the hook list marks bidi and zero-width characters like control characters (#817)
- **security:** Postbox’s own settings turn off hooks and mods in every mode but bypass (#817)

## 1.32.1 (2026-11-06)

### Fixes

- **agents:** the researcher's picture is for visual explanations, with predict-first kept
- **mock:** the demo explainer shows a picture with a control, and practice only on request
- **skills:** list all twelve content shapes in the visual-explainer run
- **agents:** an explainer is a picture with a control, and practice only on request

## 1.32.0 (2026-11-06)

### Features

- **uat:** window-paged-back, reading at the big room's first day (#531)
- **uat:** the view probe, each transcript's view each step before any screenshot (#531)
- **checks:** view-moved, the view moving or changing mode with no input between (#531)

### Fixes

- **uat:** the runner's last check pass decides the run's unverified rows
- **checks:** view-moved tallies each transcript's pairs, and says when it compared none
- **checks:** view-moved reads the runner's moves as inputs, and says when the probe saw nothing
- **checks:** view-moved spans unsettled samples, keys each finding, says when it checked nothing
- **uat:** the view probe escapes the last anchor it splices into page code
- **checks:** view-moved reads each transcript's previous sample from a map

## 1.31.0 (2026-11-06)

### Features

- **review:** Lines draws a review's attached figures as Preview does (#780)
- **uat:** triggers and a scenario for a review that shows two figures, here and on a host (#780)
- **review:** show_block's description says a review can carry images from the agent's folder (#780)
- **remote:** a review block shown from a remote host carries its images (#780)
- **review:** Preview shows a review's attached images from the item's route (#780)
- **server:** the item's route serves a review's image, same-origin only (#780)
- **review:** show_block and update_block keep a review's images with each revision (#780)
- **review:** read an attached image's type and size from its header bytes (#780)
- **review:** an image target resolves to a file attached to the block, by exact key (#780)

### Fixes

- **remote:** a host app's data file record keeps only its name, SHA-256 and size (#780)
- **review:** release a call's staged blobs when a later put fails, and 404 a gone blob (#780)
- **review:** a call's review images are kept only when an item took them (#828)
- **test:** #780's swap and blob specs remove their temp folders, as main now checks (#780)
- **remote:** a host's review call with files waits for Postbox's answer (#780)
- **review:** a refused review call never removes bytes an ordinary put has in flight (#780)
- **review:** refuse files on a review's withdraw or outcome (#780)
- **review:** keep at most 8 replaced files on a review item (#780)
- **review:** keep a review's images only when its block is shown or updated (#780)
- **review:** check every file before storing any, and keep the header's filename whole (#780)
- **server:** agentFile reads the file it opened and checked, not a link swapped in after (#780)

## 1.30.0 (2026-11-06)

### Features

- **tools:** a server bench measures the snapshot stall, /api/state, streaming and startup by size
- **tools:** the snapshot-stall bench writes through the server's writeSnapshot and seeds --items

### Fixes

- **tools:** the server bench checks its streamed reply landed, and the stall bench its seeded room
- **tools:** the server bench checks each startup replayed its log, and reports the measured count
- **tools:** the server bench writes its report whole, and a stop waits for the write
- **tools:** the snapshot stall bench refuses --items with --snapshot or --data
- **tools:** the snapshot stall bench refuses a missing or unparsable --snapshot or --data
- **tools:** the server report no longer says the reducer finds a streamed item by a scan
- **tools:** the server bench stops on SIGINT or SIGTERM after the size in progress cleans up

## 1.29.0 (2026-11-06)

### Features

- **uat:** the runner turns host1's consent on for the phase that removes Postbox there (#464)
- **uat:** fault remove-postbox, trigger host-reinstalled, and remotehosts phase 5 (#464)
- **app:** the host's card says when Postbox was installed there again with a new token (#464)
- **remote:** an install that made a new token says tokenChanged, recorded reinstalled (#464)

### Fixes

- **uat:** a fault's verb sits beside its noun, and fault() takes the host's runner (#464)
- **app:** the card says reinstalled for a day after it, not on every connect after (#464)
- **uat:** remove-postbox refuses a pre-existing install, and says why it failed (#464)
- **app:** the card says reinstalled only while the host is connected (#464)
- **remote:** Install… repairs an unreadable token here, and reinstalled needs a new install (#464)

## 1.28.1 (2026-11-06)

### Fixes

- **permissions:** Postbox matches a trailing wildcard as Claude Code does
- **permissions:** a bare push behind git's options gets its own ask rule
- **permissions:** a push behind git's own options comes to Postbox too
- **permissions:** a "no" turns a request around only for the words after it

## 1.28.0 (2026-11-06)

### Features

- **blocks:** an option may carry a description, under its label

### Fixes

- **guide:** show a form option's shape, and that an option takes only id and label
- **blocks:** a table's year or id column shows its numbers as written
- **tools:** the UAT screenshot tool gives scenes the demo's UI, and skips missing views
- **uat:** a run whose telemetry fails still writes its report and findings

## 1.27.0 (2026-11-06)

### Features

- **uat:** session-scoped, #564-b1's trigger, from a probe of whole-page lookups per session event

### Fixes

- **rail:** find the shell's root from the rail's toggle, not by a lookup over the page (#564-b1)
- **transcript:** a replaced latest reply hands its line on; lines off the page wait (#564-b1)
- **open-asks:** any item change or a removal clears the kept blocks; off-page buttons wait (#564-b1)
- **transcript:** a session event paints the lines that follow it, kept as they're drawn (#564-b1)
- **open-asks:** repaint the session’s own buttons, from blocks kept per session (#564-b1)
- **rail:** a session event looks for its rings in the rail and strip, not the whole page (#564-b1)

## 1.26.0 (2026-11-06)

### Features

- **uat:** trigger host-turn-waited-install, and phase 4's first turn waits (#464)
- **app:** show a host’s automatic install on its card and a turn’s line, with its toggle (#464)
- **remote:** put a failed automatic install's reason on the host's status for its card (#464)
- **remote:** a caller that hears a 127 waits for the install it started (#464)

### Fixes

- **remote:** Install… supersedes a failed try as present, so the card says nothing (#464)
- **remote:** Install… supersedes a failed automatic try; other versions' tries say nothing (#464)
- **remote:** a waiter on a withdrawn install throws the host's own failure, with Install… (#464)
- **remote:** Stop ends a turn's wait for the automatic install at once (#464)
- **uat:** host-turn-waited-install dates a waited turn by the message that asked for it (#464)
- **remote:** a caller waiting on a busy install goes on when the host connects (#464)

## 1.25.0 (2026-11-06)

### Features

- **tools:** the key-to-frame report records the conditions behind its numbers
- **uat:** key-frame-measured, a smoke check that a run measured its room
- **tools:** measure key-to-frame p95 by room size for PF-1

### Fixes

- **tools:** a calibration key proves Event Timing measures this composer
- **tools:** each run opens the room in a new document, and a key the page doesn't type is refused
- **tools:** judge a 1x room under one frame at 16 ms, and leave the verdict to the report
- **tools:** a key-to-frame room with a null count of missing keys is not measured
- **tools:** a key-to-frame room with too many keys missing an entry is not measured
- **tools:** the key-to-frame report says why it shows the next-frame timer
- **tools:** the key-to-frame run reads the window’s size from Chromium, and checks every edge
- **uat:** the big-room scenario measures its room, and its first phase waits for key-frame-measured
- **uat:** key-frame-measured can’t tell on a run that didn’t have --measure-key-frame on
- **uat:** a run’s key-to-frame measurement empties the composer even when it fails
- **tools:** the key-to-frame bench takes only positive whole numbers for its counts
- **tools:** Ctrl-C or SIGTERM stops the key-to-frame bench without leaving a size’s data folder
- **tools:** the key-to-frame bench removes a size’s data folder when its Postbox doesn’t start
- **tools:** the key-to-frame report shows paths relative to the repo, never absolute
- **tools:** the key-to-frame run refuses a composer outside the window
- **tools:** page.size() sizes the window too, so a key typed below 600 px is presented
- **tools:** the key-to-frame report says "1 run a size", and the p95 rounds up
- **uat:** big-room ids sort past 10,000 items, and its seed takes a count

## 1.24.1 (2026-11-06)

### Fixes

- **permissions:** a store outage stops a host turn as the store, not as the person (#721)
- **permissions:** only the person's Stop holds back an expiry note, here and on a host (#721)
- **permissions:** an expired card stops needing you, and its agent is told to ask again (#721)

## 1.24.0 (2026-11-05)

### Features

- **uat:** a runner shot keeps the view, inputs are recorded, and the tester scrolls (#531, B1b-b)

### Fixes

- **uat:** keepView puts the view back without hiding the capture's own error (#531, B1b-b)
- **uat:** keepView checks the view one frame after it puts it back, not two (#531, B1b-b)
- **uat:** telemetry clicks and reloads are recorded as inputs that move the view (#531, B1b-b)
- **uat:** a runner click scrolls only when it can't reach its control where it is (#531, B1b-b)
- **uat:** a read inside an app puts the view back, and an app click records once (#531, B1b-b)

## 1.23.1 (2026-11-05)

### Fixes

- **tests:** make the unit fixtures' host homes where their sockets fit
- **tests:** a folder a test makes read-only is made writable again in t.after
- **tests:** the last temp folders removed at a test's end are removed in t.after or by tempDir
- **tests:** the store-retry family's folders are removed even when a test fails
- **tests:** the lifecycle, shim, Ctrl-C and leftovers fixtures make their folders where sockets fit
- **tests:** tempDir removes a folder with a read-only folder inside it
- **tools:** the gate’s sweep skips a system without user ids and a temp folder it can’t list
- **tools:** a gate run folder that can’t be removed is a warning, not a failed check
- **tools:** pass Ctrl-C and SIGTERM to the gate's running stage, then remove its run folder
- **tests:** make the socket fixtures’ temp folders under TMPDIR where their socket paths fit
- **tools:** run the gate’s tests in a temp folder of the run’s own, and sweep killed runs’
- **tools:** let POSTBOX_HEAVY_DIR name the heavy-lock’s slot folder
- **tests:** the integration host and install fixtures remove the folders they make
- **tests:** read-only test folders are made writable again whatever fails
- **tests:** the store tests remove their folders even when an assertion fails
- **tests:** the store, corpus, seed and runtime tests remove their temp folders
- **tests:** the Antigravity tests remove their temp folders
- **tests:** the Kiro tests remove their temp folders
- **tests:** the permission and request tests remove their temp folders
- **tests:** the telemetry fixture removes its folders after each test file

## 1.23.0 (2026-11-05)

### Features

- **app:** the Remove confirm says it waits for an install under way, and how long (#464)
- **uat:** add the host-auto-installed trigger and the auto-install-repeated check (#464)
- **uat:** turn a staged host’s consent on through the page, and keep install tries (#464)
- **remote:** install this Postbox’s version on a host by itself, with the person’s consent (#464)

### Fixes

- **remote:** Install… refuses a host being removed, and runs its own after a withdrawn one (#464)
- **remote:** Remove waiting on an install removes nothing once Postbox has closed (#464)
- **remote:** an install a crash or close() cut off says so on the host's status (#464)
- **remote:** no install after the consent is turned off, and Remove waits for one under way (#464)
- **types:** keep nextNeed's best typed after its refusal count, for TypeScript 7 (#464)
- **remote:** refuse a linked records folder, and critic’s three smaller points (#464)
- **remote:** read the install record through one open that can’t follow a link or wait (#464)
- **remote:** refuse an install record far larger than Postbox writes, unread (#464)
- **remote:** Remove doesn’t install on the host it’s removing (#464)
- **remote:** turning the consent on reconnects a stopped host once, and no nested ternary (#464)

## 1.22.0 (2026-11-05)

### Features

- **transcript:** the view publishes what it is on the transcript, as data-view-* (#531, B1b-a)

### Fixes

- **transcript:** heard() keeps its box-size check again, so a resize leaves what you read (#88)
- **transcript:** a view that unsticks on an unheard scroll takes that scroll in once (#341)
- **transcript:** a redraw takes a vanished anchor again; the panel publishes too (#531, B1b-a)
- **transcript:** a scroll the transcript hasn't heard of yet isn't taken back by a resize (#341)

## 1.21.1 (2026-11-05)

### Fixes

- **catch-up:** heldFor reads the open card from published items (#693)
- **wakes:** a closed card's held message is due from its close, and its asker gets one note (#693)
- **wakes:** close cards after the restore, tell everyone, keep the person's latest decline (#693)
- **catch-up:** name a message held for an agent on a card that waits for the person (#693)
- **wakes:** a card whose agent is archived, removed or retired closes, and held agents hear (#693)
- **wakes:** after the person declines adding an agent, a prose mention asks no more (#693)

## 1.21.0 (2026-11-05)

### Features

- **uat:** add the erased-conversation-commands trigger to assets-delete

### Fixes

- **uat:** leave out a Bash call Claude Code never ran from work-commands-match-stream
- **uat:** split the turns' streams when only never-run sessions are left
- **uat:** refusal-without-card counts cards and refusals by agent once
- **uat:** pin how erased-session checks read the Undo window, removals and topics
- **uat:** keep every stream when no session in the state has an id
- **uat:** refusal-without-card compares each agent's refusals with its cards
- **uat:** the host half of work-files-match-stream skips erased sessions
- **uat:** checks that compare streams with the state skip erased sessions

## 1.20.5 (2026-11-05)

### Fixes

- **antigravity:** a filesystem that refuses chmod still starts the turn
- **antigravity:** hooks.json is read-only on every umask

## 1.20.4 (2026-11-05)

### Fixes

- **state:** read items by id through the index on the server and in the page
- **state:** find an item by id through one index kept outside the state

## 1.20.3 (2026-11-05)

### Fixes

- **tools:** the diff parser fails a hunk with no file, and both tools ask git for one diff shape
- **tools:** the commit scan runs through a folder reached by a symlink
- **tests:** the commit scan checks the privacy checker's own files like any other
- **tests:** the commit scan refuses git older than 2.36, naming both versions
- **tests:** scan merges, commit messages and -diff files, whatever git config says

## 1.20.2 (2026-11-05)

### Fixes

- **uat:** a recheck reads the phases a run played, and keeps them in run.json

## 1.20.1 (2026-11-05)

### Fixes

- **store:** newId always returns 8 letters or digits

## 1.20.0 (2026-11-04)

### Features

- **uat:** stage an older Postbox on a test host (#464)

### Fixes

- **uat:** record a staged host cleared at the end of the run as gone (#464)
- **uat:** test the refused-host guard, read a plain run’s phases in the recheck (#464)
- **uat:** keep --phase working on remotehosts, record the phases played, refuse a newer tag (#464)
- **uat:** refuse staging with --replace-host-install, and narrow its cleanup (#464)
- **uat:** give the staged installer the host’s full settings (#464)
- **uat:** skip the staged phase in a plain run, and clear a staged host (#464)

## 1.19.1 (2026-11-04)

### Fixes

- **tests:** the privacy check joins each stream's deltas, and scrubs denials.jsonl's split slug
- **tests:** the privacy check's case-blind home folders load on Node 22
- **tests:** the privacy check reads its own files, any case, in linear time
- **tests:** git ignores check-logs/, and the committed check log is untracked
- **tests:** close the privacy check's gaps the review found
- **tests:** scrub account usage and home paths from committed files

## 1.19.0 (2026-11-04)

### Features

- **tools:** fail a nested ternary on a line the change adds

### Fixes

- **tools:** lint-ternary fails a file with more nested ternaries than at the base
- **tools:** the lints run from a folder reached through a symlink
- **tools:** lint-ternary counts each hunk's lines, and fails cleanly outside a checkout
- **tools:** the lints run from a folder whose path has a space

## 1.18.2 (2026-11-04)

### Fixes

- **delivery:** name a newer waiting message from the turn’s sender on the next tool result

## 1.18.1 (2026-11-04)

### Fixes

- **uat:** an app click hits the button inside a matching row, and phase 3 needs one click (#366)
- **needs:** a failed reply is a card tied to its turn, so a wake keeps its Retry (#366)
- **needs:** a wake's end keeps a failed turn's Retry, and ties compare the cards' times (#366)
- **needs:** a Store Retry settles a cut-off turn's need as a restart does (#366)
- **needs:** a turn that doesn't move on keeps the turns still asking you (#366)
- **needs:** a restart keeps the need it had while its card still waits (#366)
- **needs:** the kept block is on the session, so a restart keeps it (#366)
- **needs:** a turn is the last turn from its start, and a restart sets the need it left (#366)
- **needs:** Retry falls back only to cards that wait until answered (#366)
- **needs:** a failed turn ranks ahead of every card, and is recorded as the last turn (#366)
- **needs:** a turn that doesn't move on keeps its block through a mid-turn release (#366)
- **needs:** which turn's cards count is read from the store, and every setter keeps the order (#366)
- **needs:** the turn's end notifies an app card it makes the need, and three more specs (#366)
- **needs:** the next need keeps main's order and counts several refusals (#366)
- **needs:** an agent needs you until its last waiting card is answered (#366)

## 1.18.0 (2026-11-04)

### Features

- **uat:** TRIGGERS knows #701's diagram-deferred
- **uat:** diagram-deferred, #701's trigger, from a diagram probe taken before screenshots
- **uat:** `- seed-diagrams: n` ends n of the big room's agent replies in a Mermaid diagram (#701)

### Fixes

- **uat:** #701 packet findings: seed wiring tested end to end, exact page loads, probe branches
- **uat:** diagram-deferred counts diagram pages asked for; eager frames out of view never draw
- **thread:** a diagram frame loads only as it nears the view

## 1.17.0 (2026-11-03)

### Features

- **uat:** a conversation delete can wait for a time, so it lands where a phase needs it
- **uat:** the tester deletes, restores, starts and opens conversations, and restarts locally

### Fixes

- **uat:** a delete at a time waits until the clock has reached it
- **uat:** Undo's time is taken before its click, so a turn right after Undo isn't in the window
- **uat:** the content check skips only what someone wrote, and looks things up in sets

## 1.16.1 (2026-11-03)

### Fixes

- **assets:** a write to a deleted conversation says it was deleted
- **threads:** no turn starts in a conversation's Undo window, and the purge stops any it has

## 1.16.0 (2026-11-03)

### Features

- **assets:** six tools for a conversation's assets, local and on a host

### Fixes

- **remote:** a host's refused call says Postbox may be reconnecting, not only closed
- **assets:** one set of read tools, so a host's repeat of an asset read is read again, whole
- **assets:** list_assets reads one room from its index; versions by their index

## 1.15.0 (2026-11-03)

### Features

- **assets:** the readers the asset tools share with the write path
- **assets:** released files are deleted at load, and an erased conversation takes its assets
- **assets:** one commit path for a conversation's asset versions
- **state:** a conversation's assets and the hashes their prunes release

### Fixes

- **assets:** say a conversation is being deleted, not that it's missing
- **assets:** refuse a write to a conversation that's gone or being deleted
- **assets:** a room index the reducer keeps, so a write's checks look up

## 1.14.1 (2026-11-03)

### Fixes

- **composer:** an empty composer stays one line when its placeholder wraps
- **composer:** a key typed into the composer costs one layout, not three

## 1.14.0 (2026-11-03)

### Features

- **threads:** an agent opens a topic thread from any message with open_topic (#637)

### Fixes

- **threads:** the no-handle refusal quotes its example as the list refusal does (#637)
- **threads:** agentWake refuses a wake from a summary's turn, for every tool (#637)
- **threads:** open_topic posts its message first and wakes each mention from it (#637)
- **threads:** open_topic posts its message when no wake did, and the reply says why (#637)
- **threads:** a host's queued call the gate refuses gets no reply, so it runs again (#637)
- **threads:** I6 compares the handles an open named; a refused host call keeps nothing (#637)
- **threads:** a thread's catch-up keeps an ask that mentions the agent (#507)
- **store:** a host's tool call passes the same write gate as a local one (#637)
- **threads:** a message has one topic, even while a commit is held (#637)

## 1.13.1 (2026-11-02)

### Fixes

- **blocks:** choose panels for wrapping options

## 1.13.0 (2026-11-02)

### Features

- **read-message:** read_message on an app gives its code, in parts, pinned to a version

### Fixes

- **read-message:** a part never ends inside a character; test the longer fence
- **runtime:** agents a message wasn't sent to get its attachments' paths
- **thread:** a diagram's listener goes with its frame; topic threads redraw for inherited terms

## 1.12.3 (2026-11-02)

### Fixes

- **remote:** classify launcher exits by status
- **kiro:** a session over the request size limit starts over with the usual catch-up
- **remote:** distinguish launcher startup failures

## 1.12.2 (2026-11-02)

### Fixes

- **remote:** a closed broker takes no reply or answer from Postbox (#426)
- **remote:** a closed broker starts no write, and close waits for the rest (#426)
- **remote:** broker.close waits for writes in flight, and the settle specs wait for it (#426)

## 1.12.1 (2026-11-02)

### Fixes

- **store:** every reader of a held or replayed event agrees on a rejected one (#632 review)
- **store:** replay names a commit's first rejected event, as the live path does
- **store:** a retry of a rejected commit is rejected again, not a duplicate success
- **store:** no producer may emit a stream frame's name either
- **store:** an event the reducer rejects is numbered, written and held as rejected (#609, #610)
- **state:** a reducer handler that throws changes nothing first (#609)

## 1.12.0 (2026-11-02)

### Features

- **state:** one event table decides what reaches the browser (#508)

### Fixes

- **state:** the browser boundary claims only what it enforces, and telemetry keeps public types
- **state:** freeze each event-table entry, and name the frozen switch a transcription

## 1.11.2 (2026-11-02)

### Fixes

- **server:** a failed stop of a deleted session's kept jobs is logged
- **adapters:** a stop that fails still ends the turn

## 1.11.1 (2026-11-02)

### Fixes

- **remote:** a host's change draws the rings that say where it runs, not every reply's
- **thread:** one rule finds an agent's latest reply, for its ring and its words
- **ring:** the ring beside an earlier reply says only whose it is
- **app:** a session change paints only the status words it can change
- **thread:** only an agent's latest reply's ring follows its session
- **ring:** a ring draws once for all the attributes a change sets

## 1.11.0 (2026-11-02)

### Features

- **508:** #582 part 1 remote read deadline and replay implementation
- **remote:** #582 part 3, an io seam for the broker's file calls, and the race specs T07 to T09
- **remote:** #582 part 3, one settle path for reads that can't reach Postbox

### Fixes

- **remote:** an offline answer reaches the shim before any journal write (#582)
- **remote:** driverLost does nothing on a closed broker, and a failed settle is logged (#582)
- **remote:** a reconnect during a reply's journal write still sends the call (#582)
- **remote:** a read is answered from the snapshot at once when its driving Postbox goes away (#582)

## 1.10.1 (2026-11-02)

### Fixes

- **lint:** lint-caps allows a new length rule only a level and a maxLines
- **lint:** lint-caps fails closed, and a new module gets no ceiling over the default
- **lint:** lint-caps fails a new module whose length rule is off
- **lint:** lint-caps counts a non-failing level as no limit, and reads ./ paths as one
- **lint:** lint-caps fails a nested Biome config, and a missing base in CI

## 1.10.0 (2026-11-02)

### Features

- **store:** store.pending reads a list with what is held behind a commit (#601)

### Fixes

- **ledger:** restore reads the file as the Work view shows it
- **store:** every read that decides a write reads pending, apps included (#601)

## 1.9.2 (2026-11-02)

### Fixes

- **work:** files' window buttons say later and earlier, as the other lists do
- **work:** a window around the item Work opened at moves with it
- **work:** choosing one agent's work draws its lists, not a stretch past their end
- **work:** full-screen Work draws its long lists 50 at a time
- **work:** a turn's list finds a patched entry by id, not by a scan of the ledger
- **work:** one turn's summary reads that turn's entries, not the whole ledger

## 1.9.1 (2026-11-02)

### Fixes

- **runtime:** endWork logs through console.error, as the rest of the server does
- **runtime:** a ledger that fails to end a turn is warned about, not left as an unhandled rejection
- **blobs:** a failed put removes its draft, and a put of existing bytes syncs the folder (#305)
- **blobs:** a failed folder sync rejects the put; only an unsupported one is ignored
- **blobs:** a blob is published whole through a synced draft, and kept private

## 1.9.0 (2026-11-01)

### Features

- **store:** ps start times off Linux, stale drafts swept, the lock’s refusal names the file
- **app:** the store’s status line, with Retry and the count of unsaved changes
- **runtime:** turns stop and wait while the store is closed, and what waited runs after Retry
- **mcp:** a tool that would write is refused with the cause while the store is closed
- **server:** the store’s status on the stream and state; a Retry route; writes refused while closed
- **store:** Retry reloads on a new epoch; a status for the page; a failed snapshot warns

### Fixes

- **store:** an orphaned session is found by its held stop record, not its exit
- **store:** a held wake's owner after Retry is decided by the recovered state
- **store:** one purge run at a time per persona; the reload drops owned work before reopening
- **store:** held work names its owner and the reload drops it; awaits re-check before acting
- **store:** a snapshot abandoned at close() records no warning that promises a retry
- **store:** close() re-reads what is under way until nothing new; a refused Retry says closing
- **store:** a reconcile is bound to its phase; stopKeptJobs fences its record after the await
- **store:** track every reload listener's lifetime; fence the persona purge after each forget
- **runtime:** gated timers defer, callbacks fence after awaits, a late reconciliation is tracked
- **runtime:** timers and pollers do nothing while the store is closed; Retry re-arms every timer
- **store:** close() always syncs the log, and a failed final sync keeps the lock and rejects
- **store:** close() past its bound keeps the lock and rejects; no-handle Retry latch spec
- **store:** close() draws its boundary before any await, drains with a bound, guards each step
- **store:** Retry checks for a close after each step, and close() waits for the writer’s pass too
- **store:** American spelling in a Retry comment
- **store:** close() waits for a Retry under way, and a Retry finds the store closed installs nothing
- **store:** Retry stays closed to outside writes while it reconciles, through an internal path
- **store:** Retry awaits the reload listeners’ commits before writes are announced open
- **store:** one start-time source, an epoch on each stream send, one stop path, the status first
- **store:** Retry on a store that never failed is a no-op, and the route answers 409

## 1.8.2 (2026-11-01)

### Fixes

- **queue:** report discarded holds on every purge
- **queue:** preserve held messages through send and purge
- **queue:** the purge logs what it dropped for a deleted agent; Retry in the window is held (#427)
- **queue:** hold what reaches an agent in its Undo window instead of dropping it (#427)
- **composer:** syncList keeps focus when a row leaves; Remove hands focus to the next row (#427)
- **queue:** Undo drains from the conversation, and no path delivers to an agent being deleted (#427)
- **queue:** Undo of a delete drains what the queue held back (#427)
- **composer:** no repaint takes focus; Cancel, Save and Escape keep it on the row (#427)
- **queue:** release a deleted agent's messages at the purge, so Undo finds them queued (#427)
- **queue:** a leaving agent's queued messages post to the thread; focus survives (#427)
- **composer:** queue buttons name their message; one helper lists a conversation's threads (#427)
- **composer:** a waiting line, capped offline rows, and a dialog that never loses focus (#427)
- **composer:** queued messages for busy agents move to agent mail (#427)

## 1.8.1 (2026-11-01)

### Fixes

- **runtime:** Stop and a turn's end mark the open segment by id, even held behind a commit
- **runtime:** Stop always leaves the reply saying it was stopped

## 1.8.0 (2026-11-01)

### Features

- **store:** Retry is a reload into a private candidate, installed after a fresh-descriptor sync
- **store:** a history epoch the page echoes, so a restart resyncs it
- **store:** one store per data folder, held by a lock file
- **store:** write a commit as one fsynced line and recover it

### Fixes

- **store:** close() sets its boundary first and waits for the writer; no snapshot outlives the lock
- **store:** close for good, commits resolve their last seq, the folder syncs at start
- **store:** a lock or takeover file is published whole, and unreadable contents prove nothing
- **store:** the takeover mutex names its maker and is never reclaimed for its age
- **store:** a stale takeover mutex is moved aside before it goes, so one of two starters removes it
- **store:** lock takeover, snapshot pieces, queued opId repeats and flush failures hold up
- **store:** a failed commit gives back the numbers it took, so later emits follow the applied seq
- **store:** a failed write closes the store to commits until a restart; the reload moves to 1b

## 1.7.2 (2026-10-31)

### Fixes

- **adapters:** share the fresh-start notice and explain Codex error matching
- **codex:** recover when a saved thread has no rollout

## 1.7.1 (2026-10-31)

### Fixes

- **codex:** deliver Postbox instructions through the thread protocol

## 1.7.0 (2026-10-31)

### Features

- **uat:** snapshot stall benchmark and log-based UAT tooling (#508)

### Fixes

- **uat:** address integrator review on PR #578 (#508)
- **transcript:** the thread panel notes its composer shrinking, as the conversation does
- **composer:** a growing draft in the thread panel keeps its newest message above the composer
- **uat:** measure loop delay accurately and harden stall benchmark (#508)
- **transcript:** a reply in the frame you scroll up in counts as unseen
- **transcript:** a shrink beside the transcript no longer reads as scrolling up
- **composer:** a draft that grows at the end keeps the newest message above the composer

## 1.6.0 (2026-10-31)

### Features

- **remote:** remote read contract and protocol 3 fallback (#530)

## 1.5.0 (2026-10-31)

### Features

- **projects:** set the repository a push you ask for goes to, in Settings
- **permissions:** Postbox makes a push the person asked for itself, by its consequence
- **permissions:** a git push comes to Postbox as a write outside
- **permissions:** a git push comes to Postbox as a write outside

### Fixes

- **permissions:** Postbox's push reads only its own repository, never one planted in temp
- **permissions:** a write's card names every place its command writes
- **permissions:** a write's card names every place its command writes
- **permissions:** only a plain git push goes to the request check

## 1.4.0 (2026-10-30)

### Features

- **permissions:** judge any call in Auto against the person's request
- **permissions:** a gh write the approved block names runs without a card

### Fixes

- **permissions:** no git command runs on request; only gh and MCP calls can
- **permissions:** a git command on request keeps its card when its config, hooks or target say so
- **permissions:** a request never publishes a variable, a dotfile or a file a link leads out to
- **permissions:** the person's own ask rules keep their card, and a negated quote counts for nothing
- **permissions:** the request floor matches names whole, limits MCP fields and git flags
- **permissions:** only the person's typed words or an exact confirm count
- **permissions:** an allow-list in code decides what a request may cover

## 1.3.0 (2026-10-30)

### Features

- **uat:** record where a run's time goes, per step and in all

### Fixes

- **uat:** when one verifier pass throws, wait for the other before rethrowing
- **uat:** on a tight --max-cost, the second verifier call waits instead of being refused
- **uat:** read a wait a phase names as "in two minutes"
- **uat:** a recheck keeps the live run's timing in its report
- **uat:** cap a tester-chosen wait at 30 s and end it once the agents settle
- **uat:** verify closed-issue findings and new findings at once

## 1.2.0 (2026-10-30)

### Features

- **uat:** telemetry report keeps unverified rows with check ids and counts

## 1.1.3 (2026-10-30)

### Fixes

- **thread:** an activity step repaints only its reply's activity list

## 1.1.2 (2026-10-30)

### Fixes

- **reactions:** draw the light theme's icon rim into the icons, not as a filter on each
- **transcript:** find the reply across the middle by halving, not from the top

## 1.1.1 (2026-10-30)

### Fixes

- **apps:** a check overtaken by a newer version stops, so the new one starts at once

## 1.1.0 (2026-10-30)

### Features

- **uat:** marker-before-output says it can’t check an agent on Codex, Kiro or Antigravity
- **uat:** the delivery checks say a topic thread’s mentions aren’t checked, rather than nothing
- **uat:** `- chain-limit: N` sets the chain limit of the run’s Postbox (POSTBOX_CHAIN_LIMIT)
- **uat:** --phases plays only the chosen phases and checks only their triggers
- **uat:** keep the agents' transcript lines the checks read in the run folder, for --recheck
- **uat:** wire #508's big-room seed and fault launcher into the runner
- **uat:** add the big-room seed's generated room
- **uat:** add the fault launcher that fails a turn before any output
- **uat:** add #508's delivery checks and triggers

### Fixes

- **uat:** marker-before-output exempts only a stopped turn; a saved prompt isn't delivery
- **uat:** unlabeled-repeat exempts Retry’s resend, which sends the same message again by design
- **uat:** marker-before-output skips a stopped turn, and one whose prompt reached the transcript
- **uat:** ask-dropped skips a held wake Stop, archive or removal took off its card by design
- **uat:** delivery-dropped matches a short message by its whole text, and says when it can’t tell it
- **uat:** the chain-limit setting can only lower the backstop, to a whole number from 1 to 50
- **uat:** delivery checks don't judge a turn still running as ended
- **uat:** delivery-dropped waits for a held mention's card to settle
- **uat:** edit-while-waiting serves AT-6 as well as DL-7
- **uat:** unlabeled-repeat leaves every same-text item a prompt could belong to unverified
- **uat:** ask-dropped follows a held wake a retired card moved to the next card
- **uat:** unlabeled-repeat counts a prompt only for the item it names or whose window it's in
- **uat:** edit-while-waiting matches the whole edited text, and only after the edit
- **uat:** seed the big room's review as approved, so needs-mismatch doesn't fire on the seed
- **uat:** say a delivery check can't read a turn with no recorded transcript
- **uat:** say when a delivery check can't read an agent's inputs
- **uat:** key deliveries by item id so two alike messages stay two
- **uat:** treat a topic thread's starting message as labeled, not a repeat
- **uat:** don't count Claude Code's compaction summary or meta lines as prompts

## 1.0.1 (2026-10-30)

### Fixes

- **thread:** defining a glossary term redraws only the replies that use it

## 1.0.0 (2026-10-30)

### Breaking changes

- **readme:** going back to a build before session.patch isn’t supported

### Features

- **agents:** a constant system prompt, and each turn opens with its request
- **store:** a session's changes travel as session.patch, with only the fields that changed

### Fixes

- **agents:** folded lint has its own place in the turn, after the request and before the background
- **uat:** readReceived applies session.patch, so the hostwakes checks see delivered wakes again
- **rings:** a working ring moves as one overlay, so the page isn't repainted each frame

## 0.44.9 (2026-10-30)

### Fixes

- **wakes:** one show_app call is one tool in a scheduled wake's recovery
- **wakes:** a scheduled wake's recovery keeps other MCP servers' names on their tools
- **wakes:** a react a scheduled turn calls counts toward its recovery
- **wakes:** a scheduled wake's host turn waiting or lost at a restart isn't started a second time
- **wakes:** a restart leaves a scheduled wake to a host turn only when that turn is its own
- **wakes:** a scheduled wake queued behind a turn at shutdown stays due for the restart
- **wakes:** a scheduled wake queued behind a turn you stop is settled, not left running
- **wakes:** every backend's Postbox tool calls count toward a scheduled wake's recovery
- **wakes:** a restart in a scheduled turn whose tool started sends the recovery, not the instruction
- **adapters:** kiroError types its cause, so the type check passes
- **wakes:** your Stop ends a scheduled wake, so a restart doesn't run it again
- **wakes:** one tool call reported twice is one entry in a scheduled wake's recovery
- **wakes:** a Retry after you cancel a tool-aware recovery still sends the recovery
- **wakes:** keep retry state authoritative
- **wakes:** leave lost host turns to reconnect
- **wakes:** bound network retry attempts
- **wakes:** recover scheduled checks after network loss

## 0.44.8 (2026-10-30)

### Fixes

- **adapters:** Codex and Antigravity tool calls reach the work ledger

## 0.44.7 (2026-10-29)

### Fixes

- **server:** the chain limit stays as a backstop at 50, and a chain that ends starts its count again
- **server:** no chain limit either; no wake waits on a card for a limit
- **server:** no wake limit between two agents; the composer shows the chain's count instead

## 0.44.6 (2026-10-29)

### Fixes

- **runtime:** every failed item carries whom earlier failures woke (#485)
- **adapters:** keepShape narrows on its argument, so the typecheck passes (#485)
- **adapters:** a result that repeats streamed Markdown isn't posted again (#485)
- **adapters:** an empty reply keeps its stream's shape, not its text (#485)
- **runtime:** a slash turn may end quietly, and Retry skips agents already woken (#485)
- **runtime:** a host turn that goes on wakes its mentions when it ends (#485)
- **runtime:** a failed reply's @-mentions wake their agents, marked as failed (#485)
- **adapters:** post a result's text when no text event carried it (#485)
- **runtime:** a Postbox call that acts counts as the turn's answer (#485)
- **runtime:** other agents read a failed reply's text, marked as failed (#485)
- **runtime:** a turn that ends without a reply says so, with Retry (#485)

## 0.44.5 (2026-10-29)

### Fixes

- **adapters:** preserve permission summary whitespace
- **checks:** normalize remaining Claude blocks
- **adapters:** normalize Claude message content blocks

## 0.44.4 (2026-10-29)

### Fixes

- **uat:** a retired wake card stops waiting when it was retired
- **uat:** file host-wake-said-sent against #439
- **uat:** readReceived reads on from where it got to in the store's log
- **uat:** host-wake-said-sent's evidence claims only what it checked
- **uat:** count a card asking to add an agent, which refuses wakes too
- **uat:** a card isn't counted against the wake_agent call that raised it
- **uat:** match a wake's target without case, as Postbox does
- **uat:** refused-wake-lost judges host-mode runs only
- **uat:** a declined wake card no longer reads as waiting for good
- **uat:** match hostwakes calls on what the target received, not on what's posted
- **uat:** judge a hostwakes hand-off lost by whether Postbox delivered it
- **uat:** count a held hand-off as delivered only when Postbox posts its message
- **uat:** don't count the person's turns as a hostwakes sender told of its refusal
- **uat:** tell a refused wake_agent call by the message Postbox didn't post

## 0.44.3 (2026-10-29)

### Fixes

- **threads:** distinguish missing thread tasks
- **threads:** cover every kind of thread turn
- **threads:** put a topic request before room context

## 0.44.2 (2026-10-29)

### Fixes

- **threads:** keep CJK and long tokens in glimpses
- **threads:** retain spaces across streamed glimpses
- **threads:** bound glimpse sentence scans
- **threads:** show whole-sentence thinking glimpses

## 0.44.1 (2026-10-29)

### Fixes

- **review:** use preview width for detailed drafts

## 0.44.0 (2026-10-29)

### Features

- **personas:** delete an agent, with Undo, and its memory with it (#208)

### Fixes

- **personas:** the purge skips an erased session; session Undo waits for its persona's (#208)
- **personas:** a purge cut short by a restart starts again (#208)
- **personas:** the delete sheet goes back after 3 s if the stream misses the delete (#208)
- **agents:** the overview says when Claude Code is too old to keep a memory per agent (#208)
- **personas:** refuse a session for a persona being deleted, and purge it whole (#208)
- **personas:** attaching a terminal session names around a persona being deleted (#208)
- **personas:** finish a persona delete pending at a restart, and hold its name until then (#208)
- **adapters:** each Claude Code and Agent SDK persona keeps its own memory (#208)

## 0.43.3 (2026-10-29)

### Fixes

- **apps:** keep every on-screen app running
- **apps:** parse apostrophes in unquoted attributes
- **apps:** ignore duplicate browser checks
- **apps:** pause unused frames and queue one check
- **apps:** preserve visible apps during checks
- **apps:** preserve Unicode offsets while scanning scripts
- **apps:** scan malformed script end tags safely
- **apps:** check every pending app safely
- **apps:** locate sandbox script errors
- **apps:** report stylesheet class collisions

## 0.43.2 (2026-10-29)

### Fixes

- **uat:** the verifier's prompt counts its three readings
- **uat:** the verifier reads what a wake's answer means, and judges a finding's own claim
- **uat:** the verifier can search a run's records, and is told what they hold
- **uat:** the runner's flag reactions use the inline buttons

## 0.43.1 (2026-10-29)

### Fixes

- **remote:** a rejection nothing handled on a host is logged, and its daemon keeps serving
- **server:** a rejection nothing handled is logged, and Postbox keeps running

## 0.43.0 (2026-10-28)

### Features

- **server:** agents cancel their own scheduled wakes with cancel_wake

### Fixes

- **remote:** a host call Postbox waits on is applied once, though the daemon sends it again
- **adapters:** cancel_wake is a quiet Postbox tool, with its own step label

## 0.42.3 (2026-10-28)

### Fixes

- **server:** two mentions at their bound both fit a turn's summary
- **server:** a message that mentions an agent reaches its summary whole, up to 16,000 characters

## 0.42.2 (2026-10-28)

### Fixes

- **server:** a summary that keeps an old mention doesn't call what it kept the last N
- **server:** the pointer to a mention a summary gave names the call that reads it whole
- **server:** the skip a turn's summary names reaches the newest mention it left out
- **server:** cap the mentions a summary keeps, and quote a seen mention's start
- **server:** a turn's summary keeps every mention of the agent, and says what it left out

## 0.42.1 (2026-10-28)

### Fixes

- **server:** your message to a card's target goes before the card's own wake
- **remote:** a host call Postbox waits on is applied once, though the daemon sends it again
- **app:** a retired wake card says its message went on, or asks again
- **server:** a retired wake card records when it was retired
- **server:** a retired wake card's own hand-off goes on, as its held wakes do
- **server:** Stop and archive reach a wake held on a card
- **server:** retire a wake card whose target got a turn another way
- **server:** hold a wake that needs a card while one waits, and settle it with that card

## 0.42.0 (2026-10-28)

### Features

- **agents:** subagents collapse into the agent's ring, with a toggle to list them (#477)

### Fixes

- **agents:** a subagent's row shows its step, not its narration or thoughts (#476)
- **agents:** a ring's +N no longer runs under the agent's name (#475)

## 0.41.13 (2026-10-28)

### Fixes

- **blocks:** keep raw fallback open on updates
- **activity:** keep expanded steps through updates
- **review:** keep unfinished comments through updates

## 0.41.12 (2026-10-27)

### Fixes

- **telemetry:** record activity steps incrementally

## 0.41.11 (2026-10-27)

### Fixes

- **guide:** tell Codex agents how to write to the room

## 0.41.10 (2026-10-27)

### Fixes

- **markdown:** pin escaped LaTeX closers
- **markdown:** scan LaTeX math delimiters once

## 0.41.9 (2026-10-27)

### Fixes

- **codex:** leave Auto's MCP calls to Codex's own reviewer, as on main
- **codex:** apply MCP policy to every permission mode
- **codex:** address MCP policy override paths
- **codex:** separate consecutive reply messages
- **codex:** finish web search activity
- **codex:** ask before third-party MCP tools

## 0.41.8 (2026-10-27)

### Fixes

- **kiro:** send remote prompts through stdin
- **kiro:** move host privacy warning to setup
- **reactions:** show an agent-only reaction count
- **shell:** mark the current project in places

## 0.41.7 (2026-10-27)

### Fixes

- **blocks:** reopen identical answered updates
- **blocks:** an outcome isn't a new revision, and agents no longer set one
- **blocks:** record an outcome from { id, outcome }, and show a review's real revision

## 0.41.6 (2026-10-26)

### Fixes

- **guide:** preserve existing app check guidance on review
- **apps:** report saved versions and readable browser check status

## 0.41.5 (2026-10-26)

### Fixes

- **adapters:** take a turn's tokens from its own usage, and leave a fork's cost unknown
- **ring:** draw no arc for an unknown context, and move its dot instead
- **ring:** show a subagent's unreported context as unknown, not 0%
- **adapters:** count a resumed Claude Code turn's own spend, not the session's

## 0.41.4 (2026-10-26)

### Fixes

- **permissions:** give a rule only to what it can't widen (#281)
- **permissions:** read the program by its name, and its script by path
- **permissions:** no broad rule for code given on the command line
- **permissions:** no rule wider than the command the card showed

## 0.41.3 (2026-10-26)

### Fixes

- **blocks:** tick only progress blocks with a step still running
- **transcript:** hold the ring beside each message still, so a long conversation stops repainting

## 0.41.2 (2026-10-26)

### Fixes

- **agy:** write the refusal notes when the hook doesn't check out, and say a call may ask
- **agy:** stop telling Antigravity agents their calls are refused when the hook asks for them

## 0.41.1 (2026-10-26)

### Fixes

- **markdown:** scan link delimiters once

## 0.41.0 (2026-10-26)

### Features

- **adapters:** approve writes outside Postbox through MCP and gh in Antigravity's Auto
- **adapters:** let Postbox's hook approve routine Antigravity calls in Auto

### Fixes

- **adapters:** leave web searches to the reviewer in agy's Auto, and match the persona spec
- **adapters:** leave gh writes, MCP tools and fetches with a query to the card in agy's Auto
- **adapters:** match .git and the hook's own files without case, and keep jq out of Auto
- **adapters:** stop options and the folder's own code passing as routine in Antigravity's Auto

## 0.40.4 (2026-10-26)

### Fixes

- **tools:** let SIGTERM and SIGHUP end a screenshot run, as before Playwright
- **uat:** kill Chromium when its close hangs, so a run's stop reaches Postbox
- **lint:** check page code passed to frameOf, as to evaluate and waitFor
- **uat:** drive Chromium through Playwright, so a killed run leaves no browser

## 0.40.3 (2026-10-26)

### Fixes

- **guide:** keep schedule_wake's description as on main
- **guide:** tell only Codex agents their turn ends when they reply
- **guide:** tell agents their turn ends when they reply

## 0.40.2 (2026-10-26)

### Fixes

- **composer:** say when @handle /command names no agent here
- **composer:** run @agent /command for the agent it names

## 0.40.1 (2026-10-26)

### Fixes

- **server:** remove startup error listener after bind
- **server:** a start() that can't bind its port closes what it opened
- **needs:** ⌃J tells the transcript about its scroll at once

## 0.40.0 (2026-10-26)

### Features

- **codex:** say on the persona sheet that Auto is Codex's own reviewer
- **codex:** let Codex's own reviewer decide in Auto, as Claude Code's classifier does

## 0.39.0 (2026-10-26)

### Features

- **adapters:** add Gemini 3.8 Flash 1M context window to cited models

### Fixes

- **adapters:** cite Gemini 3.8 Flash's window, 1,048,576 tokens

## 0.38.1 (2026-10-26)

### Fixes

- **codex:** pass a local folder to Codex by its real path

## 0.38.0 (2026-10-26)

### Features

- **personas:** add a GPT boilerplate using Codex

### Fixes

- **seed:** preserve boilerplates on the first start after merging main
- **codex:** discard unoffered Claude models when switching backends
- **personas:** require a confirm block for destructive or costly actions
- **codex:** label the backend default without a false model mismatch
- **personas:** describe all built-in boilerplates in the add menu
- **personas:** align GPT publishing with the agent contract
- **codex:** omit the unoffered Claude model fallback

## 0.37.1 (2026-10-26)

### Fixes

- **adapters:** treat a token count that isn't a finite number as unknown context

## 0.37.0 (2026-10-26)

### Features

- **remote:** give each host turn's shims a token of their own
- **remote:** carry a message's attachments in start, onto the host's turn folder
- **uat:** run agents on other machines over ssh, with the remotehosts scenario
- **uat:** drive the Hosts tab and Runs on as a person sets a host up
- **uat:** remote-aware checks and host-mode triggers
- **remote:** show hosts, where agents run and their remote turns' states; keep host files local
- **remote:** run a persona's turns on a host from the runtime, with states, resume and restart
- **remote:** serve Postbox's tools on a host, install its daemon, and run the harnesses there
- **remote:** run turns on a host through a daemon, a runner and a shim
- **remote:** lay the foundations for agents on remote hosts

### Fixes

- **agents:** say when /mode changed a running turn at once
- **remote:** admit a host turn's queued calls one at a time, so its shims can't pass the cap
- **remote:** drop the POSTBOX_REMOTE_HOME test hook from the host's code
- **remote:** a host card answered Allow just as the host gave up says it expired, not Allowed
- **remote:** put an urgent note first in a host call's answer, as on this computer
- **hosts:** refuse a host destination with spaces around it, rather than trim it
- **personas:** tie Runs on's errors to its select
- **hosts:** Remove's confirm says what stays, focuses Cancel first, and hands focus on after
- **permissions:** say in the panel that an agent on a host reads the host's settings files
- **remote:** cap a host turn's calls waiting for Postbox, and its record of them
- **remote:** hear a turn's messages only from the host it runs on
- **mcp:** export TOOL_DEFS from server/mcp.mjs again
- **remote:** keep ~/.ssh/config's forwards, X11, LocalCommand and host-key policy off Postbox's ssh
- **remote:** offer no Always allow on a host turn
- **uat:** refuse a host where Postbox is installed, unless --replace-host-install
- **remote:** give a host prompt's stored answer back only to the request it answered
- **uat:** a run's stop waits until its Chrome and Postbox have exited
- **checks:** splice values into the host checks' page code through js()
- **remote:** compare a host's token in constant time, and say why ssh's failure pattern is safe
- **uat:** click a host field again until it has focus
- **checks:** drop the test Chrome's background flags now that main emulates focus
- **remote:** continue a turn on its host as the turn it was, through restarts and Retry
- **remote:** keep thread.mjs under main's ceiling, and count a host's edits in Work's check
- **remote:** let a host take its own Postbox back after a dropped ssh
- **uat:** after Stop on a host, count what's left running in the run's folder
- **remote:** end a host's connection when ssh exits, and stop what it started
- **uat:** count a fault only when the host was seen cut off
- **uat:** give a scenario's permission mode to agents on Claude Code too
- **uat:** clean hosts up only by confirmed outcomes, on Ctrl-C too
- **remote:** give a host just added its status, so its card offers Install…
- **remote:** connect a host when the person installs, retries or reconnects
- **remote:** keep an answer given as Postbox shuts down, rather than crash
- **remote:** point an agent on a host at its copy of each attachment

## 0.36.4 (2026-10-26)

### Fixes

- **security:** run the scan's judge through a symlink, and choose it by what it does
- **check:** repeat a spec a retarget or merge brings in, and trust only Actions' own pass

## 0.36.3 (2026-10-26)

### Fixes

- **queue:** deliver refreshed context instead of dropping waiting handoffs
- **queue:** recheck pending batches before starting their turn
- **queue:** deliver queued wakes together and discard superseded requests

## 0.36.2 (2026-10-26)

### Fixes

- **adapters:** render context unknown on quick panel and initialize sessions at null ctx (#392)
- **adapters:** clear unknown context and cite Gemini 4 Argon window (#392)
- **adapters:** align Codex token usage shape and cite model context windows (#392)
- **adapters:** report active context usage for Antigravity and Codex (#392)

## 0.36.1 (2026-10-25)

### Fixes

- **agents:** match a running turn to its own conversation in the mode note
- **agents:** say when a running turn keeps its old permission mode
- **permissions:** let run everything answer only codex's own sandbox asks
- **permissions:** honor run everything in a turn that's already running

## 0.36.0 (2026-10-25)

### Features

- **adapters:** ask with a permission card via PreToolUse hook on Antigravity CLI (#370)

### Fixes

- **mcp:** match disconnected permission_prompt card by tool_use_id (#370)
- **adapters:** expire open permission card on disconnect and set agy hook floor to 1.4.7 (#370)
- **adapters:** use node:http without a 300s headers timeout in agy-hook (#370)

## 0.35.1 (2026-10-25)

### Fixes

- **ci:** call cancelled() only in an if, so the prompt gate runs again

## 0.35.0 (2026-10-25)

### Features

- **personas:** add the Gemini persona boilerplate

### Fixes

- **personas:** prefer b.model, disable unavailable boilerplates and keep seed order

## 0.34.0 (2026-10-25)

### Features

- **threads:** agents talk in the conversation; side threads are read-only

### Fixes

- **threads:** count each pair's wakes, and every wake a message makes
- **demo:** play the wake scene in the conversation

## 0.33.6 (2026-10-25)

### Fixes

- **settings:** its tabs wrap on a phone, so the dialog no longer scrolls sideways

## 0.33.5 (2026-10-25)

### Fixes

- **state:** the second id in a route is checked too, and the test reaches every route
- **state:** an id is a record the state has or nothing, never Object's prototype

## 0.33.4 (2026-10-25)

### Fixes

- **runtime:** an app's waiting card keeps its agent needing you through its turns

## 0.33.3 (2026-10-25)

### Fixes

- **server:** missing or bare static folders answer 404, and page files go through servedFile
- **ledger:** record a SHA-256 repository’s commits, whose shas are 64 hex
- **ledger:** git reads ignore commands a repository’s config names
- **server:** serve static files only from inside their folders, through links too
- **side-threads:** refuse a wake_agent message or post past 50,000 characters
- **datasets:** refuse a datasets folder that links out of the project
- **corpus:** hold corpus_search to 1–50 results and its first 50 book ids
- **mcp:** compare a tool call’s turn token in constant time
- **ledger:** refuse a commit sha that isn’t hex before it becomes git’s argument

## 0.33.2 (2026-10-25)

### Fixes

- **thread:** note a clamp only when it left the view at the page's end
- **thread:** keep the view on what you read when the page changes under it

## 0.33.1 (2026-10-25)

### Fixes

- **deps:** move sharp to 0.35.5 and body-parser to 2.4.0
- **uat:** pick canary words with randomInt, not a byte modulo the list
- **uat:** escape backslashes in report table cells
- **markdown:** strip tags in one place, until none is left
- **markdown:** close a fence by comparing its run, not a regular expression built from text

## 0.33.0 (2026-10-25)

### Features

- **archive:** sessions are archived and deleted with their conversation; nothing archives itself
- **wakes:** raise the wake limit from 3 to 10
- **shell:** ring-only to the ask, and no overview, Archived page or top-bar rings
- **reactions:** all five inline beside Reply in thread, with who reacted

### Fixes

- **shell:** deleting a conversation's only agent leaves it, not back into it
- **css:** the live regions don't make the page taller than the app

## 0.32.4 (2026-10-25)

### Fixes

- **uat:** keep the checkout's AGENTS.md from the tester and verifier too
- **uat:** keep the checkout's AGENTS.md out of a run's Claude Code agents

## 0.32.3 (2026-10-25)

### Fixes

- **permissions:** bound the command scan's work, and read a backslash-newline out of each part
- **uat:** the allow-once triggers import the scanner from shared/
- **permissions:** read a command's parts as the shell does for the write guard

## 0.32.2 (2026-10-25)

### Fixes

- **shell:** a waiting agent's ring and row don't say they open a dialog, or whether one is open
- **shell:** a menu closed before it listened no longer closes every later menu

## 0.32.1 (2026-10-25)

### Fixes

- **permissions:** read a backslash-newline and escaped quotes around a heredoc as the shell does
- **permissions:** read a heredoc's word as the shell does, so a quoted or dashed one isn't chained
- **permissions:** no Allow once or Always allow for a chained command, which no rule can match

## 0.32.0 (2026-10-25)

### Features

- **shell:** a needs-you ring or row goes to that agent's ask, and ⌃J lands reliably

### Fixes

- **shell:** leave modifier clicks and the top bar's ring stack to their own behavior
- **checks:** a headless check that recorded no case fails
- **checks:** keep headless Chrome's page focused, so an Escape doesn't freeze it

## 0.31.0 (2026-10-25)

### Features

- **uat:** cap a whole run's cost with --max-cost, and stop it with its report

### Fixes

- **uat:** count each resumed session's cost once

## 0.30.2 (2026-10-25)

### Fixes

- **uat:** honor send_then_stop's delay and hand the job question to the tester
- **stop:** settle a stopped turn's running steps, and its reply's header

## 0.30.1 (2026-10-24)

### Fixes

- **agents:** shorter setup guidance, safe in bypass mode, and none in agy's full rules file
- **agents:** ground setup diagnosis in evidence
- **uat:** count filed findings in recurrence

## 0.30.0 (2026-10-24)

### Features

- **reactions:** switch to the person's final icon set

## 0.29.0 (2026-10-24)

### Features

- **threads:** Summarize back from a side thread, as from a topic thread
- **composer:** ask “Did you mean @critic?” when a draft names an agent without its @

### Fixes

- **composer:** shorter thread hints, so a thread's composer sits as high as the conversation's
- **threads:** a summary's review_block wakes no one either
- **threads:** keep a queued summary pending while its turn starts
- **threads:** say on the sender line when a scheduled wake started the turn
- **threads:** give each wake an agent sends from another turn its own sender line
- **telemetry:** count agents' wake chains from each wake's message, now that wakes have no line
- **threads:** one line per side thread in the conversation, not one per wake
- **composer:** say whom a message that mentions an agent wakes, not who it replies to
- **thread:** give a later turn of the same agent its own sender line, with what woke it

## 0.28.1 (2026-10-24)

### Fixes

- **permissions:** expire a permission card a minute before Claude Code gives up on the call
- **permissions:** offer permission_prompt only to the CLI, and expire a card at 25 hours
- **permissions:** a tool card answers itself when the tool is turned on elsewhere

## 0.28.0 (2026-10-24)

### Features

- **overview:** give a card that needs you a look of its own

### Fixes

- **look:** light mode keeps its fills, and focus-clear places its message under the composer
- **contrast:** check the app's stylesheet when none is named
- **a11y:** keep what has focus clear of the sticky composer
- **ui:** mark every text button as a control, with a border or an underline
- **composer:** line up the thread panel's composer with the conversation's
- **ui:** give boxes that wrap a card's corners, not pill ends
- **ui:** show selected segments, chosen chips and on toggles as amber outlines

## 0.27.1 (2026-10-24)

### Fixes

- **threads:** space a shared reply's question as a message is
- **threads:** draw a shared reply's question apart from its answer
- **threads:** keep the question with shared replies

## 0.27.0 (2026-10-24)

### Features

- **reactions:** let agents react to any message, their own included

### Fixes

- **reactions:** flag-misplaced counts only the runner's own 🚩, and two window comments
- **reactions:** say "you" in words on a shared chip, and the review's telemetry and UAT fixes

## 0.26.0 (2026-10-24)

### Features

- **reactions:** draw each reaction with its icon

### Fixes

- **reactions:** the UAT's telemetry driver finds a reaction by its icon, and every icon is checked

## 0.25.1 (2026-10-24)

### Fixes

- **stop:** four review fixes: a stopped kept job, Send now's sender, shared groups, a stray kill
- **stop:** a stopped reply's tag grows to two lines where its words wrap, not out of its pill
- **stop:** stopping one of two kept jobs that share processes ends the other as stopped
- **stop:** say why a reply stopped, and tell the agent its kept jobs weren't stopped

## 0.25.0 (2026-10-24)

### Features

- **telemetry:** record every UAT run, and put Telemetry in Work's place
- **telemetry:** keep recordings per conversation, bound the classifier, and prove the gate
- **telemetry:** open the report in a Telemetry view beside the room
- **telemetry:** record a room, and gate its report, unlisted

### Fixes

- **telemetry:** a clone on its own data/ can't record, per the person's ruling on #239
- **telemetry:** the fourth review's findings on #239
- **telemetry:** the third review's findings on #239
- **telemetry:** the second review's findings on #239
- **telemetry:** the review's page findings on #239, and a browser check
- **telemetry:** the review's server findings on #239
- **telemetry:** react 🚩 once per item at the end of a UAT run
- **telemetry:** fixes from the first UAT runs
- **telemetry:** read only Postbox's own tool results in recording-visible

## 0.24.0 (2026-10-24)

### Features

- **review:** let an agent comment on another agent's review block
- **review:** preview a draft whole, comment on a selection, and go wide or full screen

### Fixes

- **review:** the block's agent can't rewrite or drop a reviewer's comments in a thread it sends back
- **review:** a click on an image that failed to load opens Lines at its line
- **review:** refuse a revision that would push a reviewer's kept thread past 200
- **review:** keep focus on the Comment button when the selection is heard again
- **review:** draw a review's Markdown images

## 0.23.0 (2026-10-24)

### Features

- **glossary:** link terms inside a definition, and stack their hover cards

### Fixes

- **blocks:** an escape before a carriage return no longer makes the highlighter backtrack
- **thread:** draw math, diagrams and glossary terms in a reply shared back from a thread
- **blocks:** show the code block's filename in its header, and highlight its code

## 0.22.0 (2026-10-24)

### Features

- **threads:** react to a message with an emoji, and the agent hears it as feedback

### Fixes

- **threads:** tell a thread's reactions to its own agents, and keep the review's fixes

## 0.21.0 (2026-10-24)

### Features

- **uat:** --force-agent-model runs a models: persona scenario on the run's model

## 0.20.0 (2026-10-24)

### Features

- **pane:** reopen a thread left open when you come back to its conversation
- **pane:** resize the right pane from a handle on its left edge
- **pane:** hide the sidebar while the right pane needs its room

### Fixes

- **pane:** an honest sidebar button beside the pane, and widths without the scroll bar
- **pane:** keep the sidebar button true, and the sidebar out of the pane's way
- **pane:** keep the conversation column usable beside the right pane

## 0.19.0 (2026-10-24)

### Features

- **agents:** End on a subagent's row tells its agent to stop it

### Fixes

- **side-threads:** one session per agent per conversation, and no forks

## 0.18.0 (2026-10-24)

### Features

- **work:** list what each turn did under its last reply, each row opening Work at it

### Fixes

- **work:** say which time the reply's activity line and the turn's list show
- **ledger:** record commits and branches a command makes, from git before and after it

## 0.17.0 (2026-10-24)

### Features

- **apps:** agents retire an app they no longer need with retire_app

### Fixes

- **apps:** the integrator's review fixes for retiring apps and the app check
- **kit:** review fixes for the text and control checks
- **apps:** review fixes for retiring an app
- **kit:** the app check finds controls you can't see or click
- **kit:** the app check finds text that spills out of its box or over other text

## 0.16.0 (2026-10-23)

### Features

- **blocks:** agents withdraw a block that asks, and the person can dismiss one

### Fixes

- **a11y:** screen readers hear replies as plain text, with dots in words kept
- **markdown:** \(…\) and \[…\] are math, not escaped brackets
- **markdown:** $$…$$ on one line is display math
- **blocks:** Postbox's own images load at localhost, and a failed image says so
- **blocks:** tell a topic thread's agent that its conversation's block is there

## 0.15.0 (2026-10-23)

### Features

- **side-threads:** send a side-thread message to the conversation, yourself or by an agent
- **threads:** the Threads page lists side threads beside topic threads

### Fixes

- **side-threads:** a failed side-thread turn shows on its line, with Retry, and opens at its card
- **side-threads:** the side-thread line counts every message there

## 0.14.0 (2026-10-23)

### Features

- **uat:** print recurrence by issue in uat-stats

### Fixes

- **uat:** count a closed issue's recurrence only after it closed
- **uat:** count only a closed issue's regressions as its recurrence
- **uat:** read a draft that asks to go out, and a list put to the person
- **uat:** catch an updated app its last version didn't move
- **uat:** one regression comment per issue per run, only while it stands
- **uat:** comment a regression a later filing pass finds, and never preset when gh fails
- **uat:** verify a closed issue caught again against its fix
- **uat:** stop #63's check flagging reports and exercise answers
- **uat:** read moved blocks and apps in #123's and #49's checks

## 0.13.2 (2026-10-23)

### Fixes

- **adapters:** let a permission card wait a day on the Claude Code CLI

## 0.13.1 (2026-10-23)

### Fixes

- **adapters:** a failed Codex turn says why, from the error Codex reported
- **adapters:** a folder an agent can't work in says so, not that the CLI is missing
- **store:** a reconnecting browser no longer doubles a reply that was streaming

## 0.13.0 (2026-10-23)

### Features

- **agents:** show subagents' narration, thinking and hierarchy in the agent tree

### Fixes

- **agents:** Monitor and other background tools are jobs, and a step after a kept job runs on

## 0.12.0 (2026-10-23)

### Features

- **overview:** archive a whole conversation, and idle ones after 7 days
- **overview:** lead with what needs you, and list idle conversations as rows

## 0.11.0 (2026-10-23)

### Features

- **package:** install and run Postbox as an npm package
- **server:** keep the person's data and media in ~/.postbox

## 0.10.2 (2026-10-23)

### Fixes

- **shell:** clip the version menu's second line with an ellipsis too
- **shell:** label Work, fit long menus, and keep the folder picker usable around links

## 0.10.1 (2026-10-23)

### Fixes

- **shell:** the top bar keeps focus on its control when it repaints

## 0.10.0 (2026-10-23)

### Features

- **agents:** the room tells each agent who else is here, what each does, and how to share the work

### Fixes

- **personas:** shorter seeded prompts that say what to do and why; the researcher fits code work

## 0.9.0 (2026-10-23)

### Features

- **personas:** the researcher's prompt lives in server/personas, shared with its boilerplate
- **personas:** a fresh install seeds researcher, developer and critic

### Fixes

- **threads:** the agent tree's entries wrap instead of cutting off who they're with

## 0.8.0 (2026-10-23)

### Features

- **corpus:** agents load datasets into the corpus with add_dataset, with no restart
- **apps:** send a large app and its data as files, and require the turn's token on /mcp
- **apps:** an updated app moves to the newest point in the conversation

### Fixes

- **apps:** Postbox writes an app's "Sent from" line from what it sent, with the app's summary apart
- **blocks:** a block that asks again moves to the newest point in the conversation

## 0.7.0 (2026-10-23)

### Features

- **checks:** a reply that should have been a block comes back as a lint turn; a table rule
- **permissions:** writes outside Postbox wait on a card that shows the draft before anything exists

### Fixes

- **agents:** agents learn which tools are off and can ask for one on a card; ! in a thread says so
- **codex:** approval cards for MCP tool calls name the tool, in its own case, with its arguments

## 0.6.5 (2026-10-23)

### Fixes

- **threads:** side-thread sessions show in their conversation, stop with it, and can be linked
- **threads:** one session per persona per conversation; a side-thread wake forks only a busy session

## 0.6.4 (2026-10-23)

### Fixes

- **work:** a background command says it was stopped or kept, from the job's own events

## 0.6.3 (2026-10-23)

### Fixes

- **agents:** a block's answer says the person gave it, and read_message says where an item ends
- **agents:** history and read_conversation give a block's content and answer
- **agents:** history says where it cut an item, and read_message reads it in full

## 0.6.2 (2026-10-23)

### Fixes

- **stop:** never kill a background job you chose to keep running

## 0.6.1 (2026-10-23)

### Fixes

- **uat:** run.json records the effort agents ran at, and reports' Agents line is read back

## 0.6.0 (2026-10-23)

### Features

- **work:** agents in the sidebar, a Work ledger, and Work in a right pane with full screen
- **uat:** agents run on Haiku at low effort, and measurement scenarios keep the personas' models
- **uat:** test the Agents section, the Work ledger and the right pane

### Fixes

- **uat:** a stopped run stops its Postbox, and workspaces are their own git repos
- **agents:** word the quick panel's mode help with modeHelp, which replaced KIRO_PERMISSIONS

## 0.5.0 (2026-10-23)

### Features

- **checks:** run every headless check in parallel with npm run check:browser, in CI too

### Fixes

- **checks:** check-permissions waits on a time budget, and check-all says how it picks ports
- **transcript:** scrolled up, hold still the message across the middle of the view

## 0.4.0 (2026-10-23)

### Features

- **uat:** size runs by evidence, end phases on triggers, keep runs with verdicts, refit with stats

## 0.3.0 (2026-10-23)

### Features

- **rail:** show the build's version and commit under Personas
