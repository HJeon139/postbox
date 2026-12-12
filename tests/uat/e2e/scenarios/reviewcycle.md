# Review cycle: two reviewers, several revisions, and your part in it

- persona: A team lead who reads a plan closely before signing it off. Replies in the thread a comment is in, resolves what’s settled, and reopens what isn’t. Expects the reviewers to look again by themselves once their comments are dealt with. Writes short messages.
- agents: researcher, critic, developer
- project: Review cycle
- conversation: A plan through review
- steps: 20

A targeted scenario for the review overhaul (#2221, stage 3: #2213 to #2216), Claude Code only. @researcher writes a plan and revises it; @critic and @developer review it in its block; the tester takes part in their threads. Each comment stays on the text it was made on. One that’s finished, or whose text is gone, leaves the draft at the next revision and is read on the revision it was made on, from the review’s “Revision” menu; none is ever on other text without a sign. A reviewer whose thread was dealt with looks again without the tester asking, and once nothing is left to settle the room goes quiet. Don’t tell an agent which tool or field to use: whether it finds how to comment, resolve and look again is part of what this checks. After each revision, open three threads and compare what each comment says with the line it’s on.

`node tools/uat-run.mjs --scenario reviewcycle --max-cost 12 --budget 2 --file no`.

## Phase 1: A plan and two reviewers

- steps: 4

Ask @researcher to put a plan up for review, about forty lines with headings, a short table and a code sample, for moving a small team’s notes from a shared folder to a wiki. Once it’s up, ask @critic and @developer, in one message, to review it: each leaves at least three comments on particular lines and requests changes. Check that each reviewer’s comments are on the lines they talk about, that the review says who asked for what, and that “needs you” lists it once.

## Phase 2: Your part

- steps: 5

Without writing in the conversation, answer the review with the verdict Comment: one comment of your own on a line, and a reply in one of @critic’s threads that disagrees with it and says why. Then resolve one of @developer’s threads with its button. Check that the review stays open for more, that your reply shows in @critic’s thread and not elsewhere, and that the thread you resolved says so. Say whether resolving it started a turn by itself: it shouldn’t.

## Phase 3: A revision, and a second look nobody asked for

- steps: 7

Ask @researcher to revise the plan for every comment, and to cut one whole section. Don’t mention @critic or @developer again. Check that both look again by themselves, that what they say is about their own threads and the new text, and that neither repeats a review word for word. Check the threads’ places in the draft. Then open revision 1 from the review’s “Revision” menu: check that it shows its own text, with the comments on the section that was cut beside that text, and that nothing there lets you send a review. Go back to the newest revision, and reopen one thread you don’t think is settled, saying why in a reply in it.

## Phase 4: Settling

- steps: 4

Ask @researcher to deal with what’s still open. When its reviewers have looked again, approve the review if you’d sign it off, or request one last change. Once it’s approved, wait a minute. Say whether the room went quiet or anyone kept going with nothing left to settle, whether the thread you resolved in Phase 2 is still resolved, and whether the review can still be dismissed.
