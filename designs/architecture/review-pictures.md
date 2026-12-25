# A review’s pictures for its reviewers

Part of [the architecture](../architecture.md). #2581: `read_message` gave a review’s Markdown, where a picture is only its name, so a reviewer that never opened the file could approve a picture it hadn’t seen. Now the agents asked to review it get its pictures. The code is in `server/review-pictures.mjs` and the `server/review-picture-*.mjs` modules beside it; how a host carries them is in [remote-hosts.md](remote-hosts.md), “Postbox and the daemon”.

## Turns

The turn of an agent that owes a review its word carries the pictures of the review’s current revision it hasn’t had: as image parts of the message for Claude Code, as `localImage` inputs for Codex, and as files the message names for Kiro and Antigravity to open (`capabilities.promptImages`, `server/adapters/turn-pictures.mjs`). It keeps to `REVIEW_PICTURES`, each picture as it is, and names each one it leaves out, with why and what returns it. A turn fits each review from one copy taken before any wait, and checks the revision again as it hands the batch on, where it also resolves each picture’s path once, so its text and its inputs agree.

A turn here lets its agent open the copies it names. A picture sent as a part gets no file. A turn written into a live Claude Code process holds those copies with no Read rule, as a rule would make its arguments differ from the process’s and keep the message out until the process exits (#1975); `permission_prompt` allows a Read of exactly those copies.

## Reads

`read_message` on a review gives the pictures of that revision its reader hasn’t had, as images where its backend sees a tool’s images (on a host too, when its daemon and shim carry them), and by path to the others here. It names the rest as given already, and says how to get one again: a read that names pictures (`pictures`) gives those whatever was had, so an agent that lost one, as to a compaction, can look at it again. An author’s plain read gives none of its own review’s pictures. Where a read has no route for them (a host whose agent sees no image in a tool’s answer, or a file the turn can’t open), it asks for them, and the agent’s next turn, which the ask starts, carries them: at most 3 follow-ups a revision, 12 an hour and 20 open asks a session.

## The record

What a session’s agent has of a review is one record on its session (`se.reviewPictures[itemId]`, `server/review-picture-record.mjs`), of one revision, in the backend’s conversation it went into (its backend and host): a restart doesn’t send them again, and a switch of backend does. It keeps apart what reached the agent as images (`names`), what it was given as files to open (`filed`) and what it was only told of, with why none can come (`named`), with each delivered picture’s sha256 (`shas`); all three count as had. A picture a turn or a read doesn’t carry (an SVG, or one past what a model takes) but names with the path of a copy its turn lets its agent open is a file to open, so it’s in `filed`; `named` keeps only those with no file its reader can open, as on a host. What a turn carries is held apart (`held`) until the turn reached its agent, then settles; one stopped or failed before gives it back, and one a restart cut off is dropped, unless its host turn may still be attached. What a read gives is its reader’s at once, as Postbox can’t see a tool’s answer reach the agent either way, and `pictures` recovers a lost one. Where that read can only ask, the picture is due again with the next turn, and the record keeps that its reader had it (`before`), so a verdict given meanwhile still says what the reviewer had (#2731). Every write is monotonic by revision.

## Unchanged pictures

The owner decided on 24 December 2026: send only changed pictures and name the rest. A record of a newer revision keeps what reached its reader before, by hash (`prior`, `server/review-picture-earlier.mjs`). A picture of the new revision with one of those hashes isn’t sent: the turn names it once, as given at the earlier revision, with the read that gives it again, and it counts as had, as it reached the reader then. One a read asks for by name is owed, so the turn that ask starts carries it, unchanged or not. A picture only named is named again; another backend’s conversation keeps none.

## The verdict’s flag

An agent’s verdict keeps `pictures` on its entry (the owner’s decision of 24 December 2026; [review-state.md](../review-state.md)): `received` when it had every picture of that revision as an image, an unchanged one from an earlier revision included; `files-given` when it had them all but some only as files to open, which Postbox can’t see it open: Kiro’s and Antigravity’s turns, a read that gives paths, and on any backend here an SVG or a picture past what a model takes, which its turn names with a path it may open (#2731: recorded as `not-received`, it told authors that a reviewer who had opened the file may not have looked); `not-received` when it lacked any, one only named with no file to open included, as on a host or with no size recorded; and `none` with no pictures. It never holds a verdict.

## Failures

A copy is written read-only through a temporary file and a rename, so a kill leaves the old copy or none. One that couldn’t be read or written just now (a full disk, a file gone) is `unread`: it stays due, and the next turn or read tries again; an error with no file system code is logged too. One whose size the review never recorded is `undecodable`, named once. A Stop during a fit asks for nothing.
