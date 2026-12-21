// Where server code reads store.pending, by file and function, with the reason each read decides a write: the pending
// sites tests/store-held-guard.test.mjs places. Moved out of that file, which had reached its length limit.

import { CHILD_PENDING } from './store-held-pending-children.mjs';
import { DELETE_PENDING } from './store-held-pending-deletes.mjs';
import { REMOTE_PENDING } from './store-held-pending-remote.mjs';
import { REVIEW_PENDING } from './store-held-pending-review.mjs';

/** store.pending reads. */
export const PENDING = {
  'net-fetch-line.mjs': ['lastReply'], // the agent’s last reply, which the fetch line patches: a write, so a held reply counts (#1482)
  // The agent's next need when a card is answered, the released card whose turn it may read, and the card it notifies:
  // each decides a write, so a card held behind a commit counts (#366). An offered card and the current need's card
  // (takesNeed): their times, and whether the current one still waits, decide whether the offer takes the need (#711).
  // keptBlock: the block a turn kept, in any of the agent's threads, which decides the need its end writes (#647).
  // dismissFailed: whether the reply dismissed is the one the agent waits to try again, which ends that wait (#1713).
  // threadsOf: the agent’s side and topic threads, whose cards decide its need, a topic opened behind a held commit too (#623).
  // offerNeed and releaseNeed: the session whose need is offered or released, its need and state maybe set behind a
  // held commit (#623). offerShown and stoppedNeed: the same, for a block shown mid-turn and a turn stopped (#1748),
  // and stoppedNeed's block, maybe shown behind one; reviewNeed: the same, as a review comes to be the person’s turn (#2221).
  // The block as written: a second answer finds the first held behind a commit, and an answer never lands on an
  // update held behind one (#2003).
  'blocks.mjs': ['refusal', 'refuseStale', 'reviewSend', 'act', 'told'],
  'chain-stop.mjs': ['countWake'], // the chain’s count, maybe raised behind a held commit, that a review’s wake adds to (#2216)
  'card-needs.mjs': [
    'threadsOf',
    'keptBlock',
    'keptTurns',
    'needAtStart',
    'nextNeed',
    'offerNeed',
    'offerShown',
    'stoppedNeed',
    'stoppedNeed',
    'reviewNeed',
    'takesNeed',
    'takesNeed',
    'releaseNeed',
    'releaseNeed',
    'dismissFailed',
    'dismissFailed',
  ],
  // The project a session is attached into, maybe deleted behind a held commit (#119); the mirrored reply a terminal
  // line adds to, maybe held behind a commit; and the session attachClaudeSession just made, whose transcript mirror
  // starts following. A session already attached, and the session a poll follows, maybe made or deleted behind one (#623).
  'claude-mirror.mjs': ['attachClaudeSession', 'attachClaudeSession', 'mirror', 'pollMirror', 'pollMirror'],
  // The session it starts a turn in, and the thread it answers in, maybe made or held behind a commit (#796); a Retry
  // held behind a commit, before and after a kept message is read, so a second is refused (#2003).
  'turn-run.mjs': ['deliver', 'deliver', 'waitsBehind', 'turnMessage', 'turnMessage', 'retry', 'retry'], // turnMessage: the session whose queue is listed, as the inbox reads it (#2417); waitsBehind: the session a message is offered to a live process for, maybe made behind a held commit (live-admit.mjs)
  'restart-sweep.mjs': ['settleInterrupted', 'settleFixing', 'settleDeadNeeds', 'cardOf'], // settleInterrupted: a session that waited on a process past its turn, which no restart keeps (#1975). The rest: an app left fixing, settled by whether its app-check entry still runs, a sweep that writes back (#1664); the need's card: whether it still waits, and its time on a tie, decide the need kept (#366); a session whose need has nothing to act on, settled
  'app-check-wait.mjs': ['waitForCheck'], // whether a version’s check already settled before the reply’s wait started (#337)
  'archive-runtime.mjs': ['running'], // a job kept behind a held commit, whose turn the archive pass must not move (#623)
  'amend-message.mjs': ['amendMessage', 'latestOf'], // amend_message of a message the turn may have just written behind a held commit (#212)
  'app-retire.mjs': ['retireApp', 'retireApp', 'retireApp'], // retire_app of an app the turn may have just shown
  'ask-again.mjs': ['askAgain'], // the agent’s kept turns, set at its turn’s start maybe behind a held commit, which decide whether its card is re-tied (#1868)
  'ask-question.mjs': ['tellCutOffAnswers', 'handOver'], // the blocks answered for a turn a restart cut off; and for a host question, whose answers go on when the host ends its call (#1059)
  'apps.mjs': ['appCheck', 'endFixes', 'showApp', 'updateApp', 'atNewest', 'appCodeOf'], // the check just recorded, for the reply waiting on it (#337); an agent’s apps left fixing, a sweep that writes back (#1664); show_app and update_app of an app the turn may have just shown, and what comes after it; an app review’s code as written (#2214)
  'app-entries.mjs': ['lostEvent'], // the voice line an app’s event posted, maybe behind a held commit, read when its turn starts (#1425)
  'block-show.mjs': ['showBlock', 'showBlock', 'showBlock', 'showBlock', 'shownAgain'], // show_block of an app or a block id the turn may have just shown; the review just shown, whose reviewers are asked (#2221)
  // the answer a turn brings, maybe held behind a commit as the turn starts; update_block of a block the turn just showed
  'block-changes.mjs': ['shownBy'], // the block an update is to, with what a held update made of it
  // (and askedAgain, the review as the update leaves it, for its answer)
  'block-update.mjs': ['answerDelivered'],
  'block-written.mjs': ['askedAgain'],
  'catch-up.mjs': ['moveMarkers'], // the conversation of a topic an item moved in, maybe opened behind a held commit, whose sessions' markers move (#1041)
  'delivery.mjs': ['send', 'sessionIds', 'inbox', 'wantsTurn', 'take', 'stopped'], // the sessions with inboxes, an inbox's entries and its session, maybe just made, decide each entry's next state and the wake (#796's class), as whether one is on a review does at a Stop (#2215)
  'posted-since.mjs': ['postsIn', 'postedSince'], // seed finals from pending items and read the entry’s own item, whose turn’s later parts aren’t newer posts; both affect the take (#1044)
  // the handle of the agent that already has a message the person edits, its recipients, and the agents an edit leaves
  // out, maybe written behind a held commit; the text of the message the person removed, for its sender; and whom the
  // person’s own was removed for; and the review an ask taken out of a queue was about (#2221); and whether the message edited was sent to everyone, which its edit may keep (#2261)
  'entry-queue.mjs': ['editEntry', 'editEntry', 'editEntry', 'leaveOut', 'cancelEntry', 'cancelEntry', 'removedUnread'],
  // the mention a quiet turn didn’t answer, maybe posted in the same held write, quoted in its sender’s notice, and a
  // temporary sender’s parent, which hears in its place (#2531)
  'empty-reply.mjs': ['tellSenders', 'parentOf', 'parentOf'],
  // the item an entry gives the turn whole, maybe settled in the same held write; the person’s message, posted at send
  // and the thread a summary request summarizes, maybe opened behind a held commit, for where its reply posts (#1425)
  // and an input’s entries’ items, their files and its thread, maybe written in the same held write (#1427); and
  // whether a review’s block is still answered when its entry starts the turn (#716), and a re-review’s (#2216);
  // and entrySize, Delivery's sizeOf: the item an entry points at as take decides what a turn holds, maybe added in the
  // same held write
  'turns.mjs': ['entrySize', 'inputOf', 'inputOf', 'readItem', 'summaryOf', 'messageOf', 'messageOf', 'messageOf', 'messageOf', 'personMessage'],
  'turn-service.mjs': ['retryEntries'], // whether the session a Retry wakes is still failed, maybe written behind a held commit (#1429)
  'queue-convert.mjs': ['convertOne', 'convertOne', 'notDelivered'], // the agents a stored queue's row waited for or came from, and the item an earlier conversion posted for it, read as the start's writes leave them (#1423)
  // A wake's schedule, maybe just scheduled, changed or removed behind a held commit: arming its timer, firing it,
  // recording its tools, settling or canceling it, and the per-agent limit each decide a write (#623); a Retry's wake
  // line, whose recovery note may be held with its cancel; and the wakes a deleted session leaves, any of them maybe
  // scheduled behind a held commit (#1670).
  'schedule-tools.mjs': ['cancelWake', 'scheduleWakeTool'],
  // A checks wake's schedule (#2520), before gh is run and again after, since a cancel or its limit firing meanwhile
  // decides whether it's written and fired; and to read again after a read gh couldn't answer, with the latest schedule.
  'checks-wake.mjs': ['pollChecks', 'pollChecks', 'pollChecks', 'pollChecks'],
  // A stalled room's wake (#1746): its threads, agents, schedules and open blocks, read as a write held behind a commit
  // leaves them, since they decide whether an agent is woken.
  'stall-wakes.mjs': ['checkStalls', 'wakeFor', 'wakeFor', 'wakeFor'],
  'scheduled-wakes.mjs': [
    'armWake',
    'fireScheduledWake',
    'fireScheduledWake',
    'prepareScheduledRetry',
    'prepareScheduledRetry',
    'addTool',
    'settleScheduledWake',
    'settleScheduledWake',
    'cancelWakeSchedule',
    'noteScheduledTurn',
    // retryHostWake: the session’s host turn and the wake that names it, either maybe written behind a held commit (#466)
    'retryHostWake',
    'retryHostWake',
    'dropSchedulesOf',
    'dropScheduledWake',
  ],
  // the item a repeated send's first try posted, and its conversation, either maybe behind a held commit (#1138, #1292)
  'send-message.mjs': ['repeatOf', 'repeatOf'],
  // Whether an entry’s message waits for a file still uploading decides the take, the message as written is what an
  // upload’s end patches, and whether another of its files is still uploading decides whether one not begun fails, a message held behind a commit included (#2064).
  'arriving-uploads.mjs': ['waitsForFile', 'stillArriving', 'settleItem'],
  // A reply that asks a person (#1742): the message its turn took, for its sender; the session and the asks it keeps,
  // as the reply’s mark is written; and every session’s asks on a view. Each may be behind a held commit, as the reply is.
  'person-mentions.mjs': ['peopleAsked', 'keep', 'markAsks', 'readAsks', 'readAsks', 'readAsks', 'nextAsk'],
  'persona-create.mjs': ['createPersonaFor'], // the conversation a new agent joins, maybe started behind a held commit (#1292)
  'held-session.mjs': ['heldSession'], // a delivery to a session just made behind a held commit waits until it's published (#796's class in sessions)
  'hosted-saved-folders.mjs': ['dropServerFolders'], // the conversations whose saved server folders a hosted start clears, as written (#1982)
  // A job's end: the list it leaves, whether a kept job still runs to hold the steps, and the steps to stall (#957).
  // The jobs Stop keeps, the job a report updates, and the jobs a turn's end settles, any maybe recorded behind a held
  // commit (#623).
  'job-records.mjs': ['runningJobs', 'recordJob', 'endJob', 'endJob', 'endJob', 'runningProgress', 'setJobStep', 'settleJobs', 'settleJobs', 'settleJobs'],
  'kept-jobs.mjs': ['keptJobs'], // the jobs kept, any maybe kept behind a held commit, which the poll watches and a delete stops (#623)
  'turn-held.mjs': ['heldBy'], // a failed turn's jobs, maybe recorded behind a held commit, which its reply says it held (#623)
  // the ledger reads back its own entries; the turn’s blocks and apps; and convOf, the conversation whose work list a
  // turn’s entry goes in, through a topic maybe opened behind a held commit (#623)
  // entry() reads one entry of the pending list through its view’s index (#2083), which entries() can’t give it.
  'ledger.mjs': ['convOf', 'convOf', 'entries', 'entry', 'workQuery', 'recordPublishes', 'recordPublishes'],
  // the folder a host turn works in, which its edits resolve against, from a turn started behind a held commit (#623)
  'ledger-remote.mjs': ['hostFolder'],
  // the turn’s replies, maybe held behind a commit: their diagrams decide its lint turn and the session’s diagramsLinted
  // (#731); and the session’s diagramsLinted, maybe written behind one, which decides whether a diagram is told again (#623)
  'diagram-check.mjs': ['rememberDiagrams', 'diagramCheck', 'syntaxCheck'],
  'app-animating.mjs': ['appAnimating'], // the app, maybe held behind a commit: whether its version was told decides the write that marks it (#438)
  'lint-delivery.mjs': ['sendLint'], // the apps the turn showed, still being checked
  // A process that ran on past its turn (#1975): the session a turn the CLI starts itself works in, whether it shows the
  // wait on background work, and at the exit, the session whose wait ends and whose held progress steps stall, each
  // maybe written behind a held commit (#623).
  'live-process.mjs': ['cliTurn', 'waitingOnProcess', 'processGone', 'processGone', 'replyOf'], // replyOf: the reply an idle Stop’s line goes under, maybe added behind a held commit (#2182)
  'live-stop.mjs': ['processJobs', 'endLiveProcess', 'endLiveProcess', 'releaseHeld', 'watchIdleStop'], // endLiveProcess: the session and its persona whose process no longer runs on, maybe made behind a held commit. The rest: the jobs Stop keeps or stops with the process, maybe recorded behind a held commit; the session whose waiting messages go on, and whose “Stopping” settles, maybe made behind one
  ...CHILD_PENDING,
  'live-wakes.mjs': ['wakeForStoppedJobs', 'wakeForUncommittedWork'], // the session the wake goes to, maybe made behind a held commit, as Delivery’s send reads it
  'narrow-save.mjs': ['guardNarrowing', 'guardNarrowing', 'narrowedSince', 'updatePersonaGuarded'], // the sessions a save reaches, each one’s probe turn and its conversation’s title for the confirm, and the session whose grant a save narrowed since its process started, maybe made behind a held commit
  'live-buffer.mjs': ['liveSession', 'closeLive', 'liveUpdate', 'liveFields'], // a live field sent only when it differs from the stored one, put back to it at the turn’s end, a running turn’s state stored only when it changed, and its calls and step from what was stored as it began, held writes included
  // The session an answered refusal releases, tells and adds its allow-once rule to, maybe written behind a held commit
  // (#1896).
  'denial-answer.mjs': ['answerDenial', 'answerDenial', 'answerDenial'], // the card as written, before and after Always’s settings write, and its session: a second answer finds the first (#2003)
  'permission-cards.mjs': ['resolvePermission', 'recordDenial'], // an answer held behind a commit, so a second is a repeat (#2003); the same refused call, once
  'permission-expiry.mjs': ['tellExpired', 'dismissPermission'], // the card a turn’s end just expired, told about once (#721); a Dismiss held behind a commit, so a second is refused (#2003)
  'permission-prompt.mjs': ['permission'], // the card the call waits on
  'reactions.mjs': ['toggleReaction'], // the item’s reactions as written, so a second toggle behind a held commit doesn’t overwrite the first (#2067)
  'read-folders.mjs': ['inReadFolder'], // whether a read is allowed with no card: a removal held behind a commit counts at once (#1074)
  ...REMOTE_PENDING,
  ...REVIEW_PENDING,
  // moveUnplaced: whether the reply as written holds a moved step decides what is written of it, its move or the whole step (#2091).
  'reply-segment.mjs': ['wordsSegment', 'placeStep', 'moveUnplaced'], // whether the turn’s open part is still its thread’s last decides where its next words and steps go
  // The conversation createThread just wrote, with the agents it joined: its route’s answer is its own write, which a
  // held commit keeps out of the published state (#1247’s class). And the agent deletePersona deletes, with its sessions,
  // any of them maybe made behind a held commit. The constructor binds Checks' send, which reads the
  // session a lint turn's entry goes to when it names no thread.
  'runtime.mjs': ['constructor', 'createThread', 'resolveProposal', 'deletePersona'], // resolveProposal: the proposal as written, so a second answer finds the first held (#2003)
  // The reply with the mention, a side line right after its add, and sweeps of hop cards; the conversation's hop count,
  // the topic the wake answers in, and endChain's hops and queued wakes, each maybe held behind a commit (#796).
  // A session's change and notice diff against the session a held change left (#796's class in sessions).
  // A streamed chunk's state check, a compaction's number and a tool result's urgent notes read the session a held write
  // left, so a stream holds one patch, not one per chunk, a held compaction counts, and a held note is given. A delivery reads its session pending too (runtime.mjs
  // deliver, twice): the last summary's givenMentions and seenItem, and a notice, held, are seen, not given again or lost (#506). Whether a thread has a persona's session already
  // reads its pending members and sessions, so a second mention behind a held commit finds the session the first made.
  // With run clocks on (#1526): every decision on a run clock (its route, its timer, a turn’s line, Delivery’s hold),
  // on the clock as held writes will leave it; the session its route names, which a held delete may have removed; and
  // the host stops its pause or expiry waits on, which the stop itself just wrote; and, as Postbox starts or Retry
  // reloads, the session whose agent’s host the restored line names, read as clockNote reads it.
  'run-clock-install.mjs': ['installRunClock'],
  'run-clock.mjs': ['clockOf', 'unconfirmedStops', 'clockAction', 'rearmClocks'],
  // Whether a turn is kept for the resume: its clock may have expired behind a held commit, and then it can never run.
  // The refusal’s words: the agent’s handle, and whether its clock is paused, maybe written behind a held commit.
  'run-clock-held.mjs': ['holdForClock', 'refuseWhileHeld', 'refuseWhileHeld'],
  // The session a clock line names, maybe just made, says which conversation the line goes to; and that
  // conversation’s newest clock line, maybe just added, whether a holding clock still needs one.
  'run-clock-notes.mjs': ['clockNote', 'repairClockNote', 'repairClockNote'],
  // An agent changed or deleted, and a deleted agent’s sessions, any of them maybe made behind a held commit.
  ...DELETE_PENDING,
  // The project a push repository is set on, maybe deleted behind a held commit, so the write doesn’t bring it back (#119).
  'projects.mjs': ['setPushUrl'],
  // pendingIn: a thread's sessions, for a read that decides whether to make one; ensure: the agent it joins, which the
  // same request may have just made; update and remove: the session they write; needAt: the need's item's time, maybe
  // added behind a held commit (#1155); forgetReported: an agent’s sessions whose last report a backend switch drops
  // (#1315); stampNeeds: the session it stamps; unarchive: what an older Postbox archived, the threads and sessions it
  // rewrites as the store loads.
  // The turn’s last reply, which goes back to whom woke it (#1518), maybe settled behind a held commit; and the replies
  // that woke it, whose reactions decide whether it goes back at all (#1553), a reaction maybe behind a held commit too.
  // And the agent’s reply before it in the thread, whose mark says its turn only wrote (#1591), maybe behind one as well.
  // markReacted: the turn’s replies, which it marks with whom it only reacted to (#1974), maybe settled behind one too.
  'reply-back.mjs': ['planBack', 'wroteOnlyTo', 'reactedTo', 'markReacted'],
  // needFor: the room’s last person, whom a need rings (#1742), maybe written behind a held commit, as the need’s item.
  'sessions.mjs': ['pendingIn', 'pendingIn', 'ensure', 'update', 'needAt', 'needFor', 'remove', 'forgetReported', 'stampNeeds', 'unarchive'],
  // A command’s item, maybe deleted behind a held commit, before its output or its end is written; and the agent and
  // project whose folder it runs in, maybe made or changed behind one (#1292).
  'shell-runs.mjs': ['commandFolder', 'commandFolder', 'commandOutput', 'endCommand'],
  'subagent-end.mjs': ['endSubagent', 'withUrgent'], // an end asked behind a held commit, so it isn't asked twice (#623)
  // Stop's stopped entries name the message each sender sent, maybe settled behind a held commit. A topic's conversation,
  // which its session joins, and who answers in it, read as a topic opened behind a held commit leaves them (#1292).
  // deletedFrom: whether an agent left the conversation, which decides who answers or writes a
  // summary (#283), maybe behind a held commit.
  // A thread’s apps, removed in a sweep; and the threads’ members and sessions it erases, maybe made behind a held commit.
  'thread-erase.mjs': ['eraseThreads', 'eraseThreads', 'eraseThreads', 'eraseThreads'],
  // The thread a turn answers in, as deliver chose it from pending, and the topic a turn's end settles: a topic
  // open_topic just opened, held (#796).
  // threadLines: the threads told and the catch-ups read, maybe written behind a held commit, so none is told twice (#623).
  'thread-catch-up.mjs': ['threadHeader', 'threadTail', 'threadCatchUp', 'threadLines'],
  'thread-summary.mjs': ['settleThread'],
  // Every write of a thread that exists starts from it (#796), and toWrite refuses one that doesn’t exist there. Then
  // the turn’s own items, a move after a pending read, and the thread a topic reply count goes to, maybe opened or
  // deleting behind a held commit (#796). A reply a patch settles, streaming as the patch before it left it, and that
  // reply and its thread as item.final carries them, both maybe held (#1367). And the project a new conversation starts
  // in, maybe deleted behind a held commit (#119).
  // conversationToWrite: the conversation a write lands in, through a topic maybe opened behind a held commit (#623).
  // glossaryFor: given the pending thread reader, each thread’s glossary as written, a term defined behind a held
  // commit too, which decides the term problems a turn’s end writes (#1819).
  // notify: whom the agent’s need is for as a notice is raised (#1742), written a moment before, maybe behind a held commit.
  'threads.mjs': [
    'create',
    'patch',
    'toWrite',
    'pending',
    'addItem',
    'addItem',
    'patchItem',
    'patchItem',
    'patchItem',
    'bringForward',
    'conversationToWrite',
    'glossaryFor',
    'notify',
  ],
  // A finished turn’s checks: its lineage, through a topic maybe opened behind a held commit (#623), its own block and
  // the terms and apps it introduced, and the progress steps it stalls. roomTerms: the lineage’s items and apps, read
  // only for a reply with a coined term (#2113).
  // endChecks: the diagrams reported before, maybe written behind a held commit (#623).
  // checkTurn's blocks shown: the turn's own items, through the turn index (#2113).
  'turn-checks.mjs': ['endChecks', 'checkTurn', 'checkTurn', 'checkTurn', 'roomTerms', 'roomTerms', 'stallSteps'],
  'turn-context.mjs': ['text', 'compaction'], // a streamed chunk's state check and a compaction's number, from the session a held write left
  'turn-end-work.mjs': ['workLine'], // the turn’s own reply or block, to carry its line, maybe held behind a commit
  // a turn’s end: its session and its own items, maybe held behind a commit (#796, #623); settleReplies: the turn’s own
  // items, through the turn index (#2113), whose status and checkpoint it writes
  'turn-finish.mjs': ['endTurn', 'endTurn', 'settleReplies'],
  // the thread a turn’s reply count goes to, maybe held behind a commit (#796); the need’s card, whose turn says whether
  // it rang before (#1868); the turn’s own asking blocks, through the turn index (#2113), which decide the need it writes
  'turn-needs.mjs': ['needsAfter', 'needsAfter', 'needsAfter'],
  // The quota marks that decide a mark or its clearing, and the persona that says whose quota it is, each maybe held
  // behind a commit (#442).
  // outOfQuota: the refused session’s own mark until now, which decides how long the next try waits (#2344).
  // placeOf: a session’s place, which decides whether a refusal’s mark holds for it (#2484). keepHolding: the moved
  // persona’s own marks, which it drops where they no longer hold (#2484).
  'turn-quota.mjs': ['quotaKey', 'sessionsOn', 'placeOf', 'outOfQuota', 'keepHolding', 'quotaMoved'],
  // The session as it is at each step of sending its refused replies again: gone, out of quota again, or with another
  // refused meanwhile (#2344). And the words of what waits behind the first turn, as written, and whether one still waits.
  'quota-again.mjs': ['newerLeft', 'newerLeft', 'sendAgain', 'goAgain', 'goAgain', 'goAgain'],
  'quota-cut.mjs': ['cutOffOf'], // which refused replies still wait to go again: not one retried or dismissed behind a held commit
  // The count of a provider’s failures in a row, which decides whether a turn tries again or stops; the wait and its
  // reply forgetWait clears, only if there is one; and whether a wait’s end, or a refused retry, still belongs to the
  // session’s wait, and whether the reply a refused retry names is still failed (retryRefused): each maybe held behind
  // a commit (#1713).
  'turn-transient.mjs': ['forgetWait', 'forgetWait', 'transientRetry', 'armRetry', 'retryRefused', 'retryRefused', 'retryNeedsPerson'],
  // Whether a wake the network took was re-armed, which decides whether its failure needs the person; and whether the
  // session still waits for that schedule, which its fire or end clears: each maybe held behind a commit (#466).
  'wake-retry.mjs': ['wakeRetry', 'endWakeRetry'],
  // Stop's session as its own write of heldSteps left it, so Keep running's steps run on behind a held commit (#1042).
  'turn-stop.mjs': ['stop', 'turnExited', 'idleStop'],
  // Whether a newer tools-down note was set, maybe behind a held commit, before a turn that never reached its agent
  // gives back the one it took (#1171), with the notices it took (#1904). neverReached: whether a host turn’s link gave
  // up, maybe behind a held commit, so it runs on there and gives nothing back (#1904).
  'store-outage.mjs': ['neverReached', 'takenBack'],
  'stop-record.mjs': ['recordStopped'], // the stopped turn’s segments still streaming, maybe held behind a commit (#602)
  'tool-ask.mjs': ['askForTool', 'resolveToolAsk', 'settleToolAsks'], // a second ask for the same tool, a second answer to one held behind a commit (#2003), and the sweep that settles open asks
  // The live view cards, in a conversation or across Postbox, which decide whether to add another (#95), which card an
  // agent is noted on, and which the person’s answer settles; who is noted on a card as it settles, and each one’s
  // session as delivery reads it, which decide who is told (#1927).
  'view-app/consent.mjs': ['liveCards', 'resolveViewAsk', 'settle', 'settle'], // resolveViewAsk: the card as written, so a second answer finds the first held (#2003)
  // one topic per message, the item's thread and I6's check, each maybe held behind a commit (#637); and who answers in
  // a new topic, read as the conversation was written (#1292); conversationOf’s topics, maybe opened behind a held commit (#623)
  'topic-open.mjs': ['startTopic', 'startTopic', 'startTopic', 'conversationOf', 'conversationOf', 'repeatOf'],
  'waiting-list.mjs': ['whereOf', 'aboutOf'], // a waiting entry’s thread and message, either maybe made behind a held commit (#2417)
  'wake-cards.mjs': ['lastAddAnswer', 'openCard', 'resolveHop'], // a declined add, so a mention asks no more (#693), and its lift by the person’s add (#789); another wake’s held hop card, so a second isn’t made; an answer held behind a commit, so a second is refused (#2003)
  'asset-tools.mjs': ['assetTools'], // the room write_asset files into, through a topic maybe opened behind a held commit (#623)
  // bring_to_conversation: the thread it’s called in and its conversation, where the post lands, maybe opened behind a held commit (#623)
  'bring.mjs': ['offersBring', 'bringToConversation', 'bringToConversation'],
  // shareToConversation: the item’s sharedAt as written (#2067); postSummary: the turn’s own replies, through the turn
  // index (#2113), each marked as sent; shareText: the title a shared post carries, of a topic maybe opened behind a
  // held commit (#623)
  'share-back.mjs': ['shareToConversation', 'postSummary', 'shareText'],
  // define_term: the lineage and its glossaries, maybe held behind a commit, for whether the term overrides the
  // conversation’s definition (#1819).
  'ui-tools.mjs': ['defineTerm'],
  'write-intent.mjs': ['stillOpen', 'stopRequested', 'stopRequested'], // the turn’s own lines, and the person’s held Stop on one; a Stop held behind a commit, and the turn’s allowed calls as written (#2003)
};
