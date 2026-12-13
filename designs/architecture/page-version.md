# The page loads itself again when Postbox’s version changes

Part of [the architecture](../architecture.md).

**Status:** built, 13 December 2026. It has to be released before a review’s comments move to a file of their own ([`review-threads.md`](review-threads.md)).

## Why

A tab stays open for days, and a new Postbox starts under it. The page then loads the new server’s state, but goes on running the old code (`resync`, `app/js/client.mjs`). Until now old code could read new state. After the move it can’t: it would show reviews with no comments, and the person’s unsent reply as “in a comment its agent deleted”.

## Decision

**The page loads itself again when the server runs another build than its own,** at the first moment nothing of the person’s would be lost. It says nothing about it: no notice, card or button. Someone looking at the page sees it draw again, so it waits until they’ve been still for a while, or have gone to another tab.

- **Its own build** is stamped on the page’s HTML as the server sends it (`data-build`, the version and the commit). The first state it loads isn’t enough: the HTML, the modules and the state are separate requests, and an update can come between them.
- **It looks when it loads a state,** which it does each time the server starts (`resync`, `app/js/client.mjs`), and before it draws that state. If it can’t go then, it draws it, and looks again each second.
- **It asks before it goes.** It fetches `/` first, and goes only if that answers with the new build’s stamp. A server that’s still starting, a sign-in that has run out, or no answer leave the page as it is.
- **Once for each start of the server** in a tab, kept by the state’s `epoch`, so a page from a cache, or two servers answering in turn, can’t make it loop. Storage that’s refused means it doesn’t go.

**It waits for what a load loses, and for nothing else.** That was tested, not read from the code:

| Kept over a load | Lost |
|---|---|
| A composer’s words and its finished uploads, in every conversation | An open comment or reply box, words set aside for another box, a draft comment’s edit, a correction |
| A review’s draft comments, with the verdict chosen | A verdict chosen with no comment; what’s picked in a choice or filled in a form |
| A message on its way, or waiting for a connection | Anything in an open dialog; an upload on its way |
| The conversation, and the thread or Work beside it | Where the person was reading, and the composer’s focus and caret: the page now brings these back itself |

An alternative was to carry all of it in storage and wait for nothing. Another version’s code would read it back, for every kind of half-written state there is, and a mistake there loses the words it was for.

## Rows

“Waits” means it looks again each second, and goes once nothing holds it.

| # | When | Then |
|---|---|---|
| 1 | Postbox starts again as another build, and nothing holds the page | it loads again: the same conversation and pane |
| 2 | As the same build, or after Retry | it doesn’t |
| 3 | An update comes between the page’s HTML and its state | it loads again |
| 4 | A composer has words, here or in another conversation | it goes: they’re there after, and so are the focus and caret of the one on screen |
| 5 | The browser wouldn’t keep a composer’s words, or a review’s draft | waits |
| 6 | Words in an open comment or reply box or set aside for one, a draft comment’s changed edit, a correction’s box, or a verdict chosen with no comment: in any review drawn since the page loaded | waits |
| 7 | A choice or form still open has something picked or filled, or changed from how it started, in any conversation drawn since the page loaded | waits. Answered or closed since, it doesn’t count |
| 8 | Any other field on the page has been changed and isn’t empty | waits |
| 9 | A dialog or a menu is open, or a review, an app or a thread is full screen | waits |
| 10 | An upload is on its way; a request has no answer yet, for up to 10 seconds | waits |
| 11 | The person is in an agent’s app; or a video or audio of the page’s plays | waits |
| 12 | The tab shows, and a key, a press, the wheel, a finger or the pointer moved in the last 30 seconds | waits. In a tab that isn’t showing, one second |
| 13 | They were following the end | it follows the end after |
| 14 | They were reading higher up, in the conversation or the thread beside it, however far from the end | that message is where it was in the window, to 2 px, and the count of new ones below it stays |
| 15 | That message is gone | the conversation opens as it would |
| 16 | The address names a message (`m=`) it went to earlier | the place wins: it isn’t taken there again |
| 17 | The server doesn’t answer, is still starting, or sends to a sign-in | the page stays, and looks again |
| 18 | Two servers of different builds answer in turn | at most one load for each |
| 19 | Back to the build before, and on again | it loads each time |
| 20 | The browser keeps nothing for the page | it never loads itself |

**Accepted:** comments opened on a review fold, as at any load, and one shown at an older revision is back on the current one. An agent’s app loses what it keeps only in itself if the person isn’t in it: the page can’t see inside one. Words left for good in a box or a form keep the old page for as long as they’re there.
