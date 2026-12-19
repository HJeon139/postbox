# Review media: the case sheets for #2219 and #2220

**Status:** approved by the owner on 12 December 2026, after adversarial reviews of the design and the plan. Sheets 1 (#2252), 2 (#2269) and 3 are built. Each sheet is one pull request’s definition of done: its rows become tests that fail before the code exists. The reasons are in [`review-experience.md`](review-experience.md) and [`architecture/review-media.md`](architecture/review-media.md).

How to read a row: **From** says what decided it. *Design*: one of the two docs. *Ruling*: the owner. *Today*: how it works now, kept. *New*: filled in here.

“Its place” is where the draft names the file. “Skipped” means the review shows without that file, the agent’s answer names it and why, and its place shows its alt text and why.

## The pull requests, in order

```mermaid
flowchart LR
  P1["1. One bad file is skipped"] --> P2["2. Video, and bigger GIFs"]
  P2 --> P3["3. SVG and AVIF"]
  P2 --> P4["4. Any size, in the background"]
  P4 --> P5["5. From a remote host"]
  P5 --> P6["6. Play while it copies"]
  P2 --> P7["7. A point or a box"]
  J["The review’s comment journal (review-cases.md, 7)"] --> P4
  J --> P7
  P7 --> P8["8. Comments on a frame"]
  P4 --> P9["9. A long text by its lines"]
  P7 --> P9
```

2, 4, 5 and 7 can’t be reverted once released: an older Postbox can’t use what they leave. They’re fixed forward. The others can be. Points and boxes on a diagram (#2220) need a sheet of their own, later.

## 1. One bad file is skipped

The same types and sizes as today.

| # | When | Then | From |
|---|---|---|---|
| 1.1 | A review names four files, and one is a ZIP | it shows with the other three, in Preview and in Lines | Design |
| 1.2 | The same | the agent’s answer names the file and why, on one line | Design |
| 1.3 | The same | its place shows its alt text and why, also after a reload | Design |
| 1.4 | A file is missing, outside the agent’s folder, a folder or a pipe, too large, or too many pixels | the same, with its own reason and what to do next | Design |
| 1.5 | A file is over 5 MiB, or a picture over the pixel limits | skipped, naming the limit | Design |
| 1.6 | The files pass 20 MiB together | the ones that fit, in the order sent, are taken; the rest are skipped | New |
| 1.7 | Every file is bad | the review still shows | New |
| 1.8 | A file’s name can’t be used (“my clip.gif”) | skipped; its place says which characters a name can have | New |
| 1.9 | Two files share a name | the first is taken, and its place shows it; the answer says the second was skipped | New |
| 1.10 | A call names 10 files | the first 8 are looked at, and the answer names the other 2 as skipped | New |
| 1.11 | The draft never names a skipped file | only the agent’s answer says so | New |
| 1.12 | A revision sends a bad copy of a file that was good | its place says why, and doesn’t show the old picture | New |
| 1.13 | The next revision sends a good one | it shows, and the reason is gone | New |
| 1.14 | A revision names no files at all | the files, and the reasons for skipped ones, stay as they were | Today; New (reasons) |
| 1.15 | A name or a path is 10,000 characters long | it’s cut before it’s stored or shown | New |
| 1.16 | A file’s name or reason holds HTML | it shows as plain text | Today |
| 1.17 | `files` isn’t a list | the whole call is refused, and nothing is shown | Today |
| 1.18 | The block itself is invalid | the whole call is refused, and none of its files is kept on disk | Today |
| 1.19 | An agent on a remote host sends a bad file | the same as here; it still waits for the answer | Today; Design |
| 1.20 | Another agent reads the review | it reads which files were skipped, and why | New |
| 1.21 | By screen reader | its place reads as its alt text, then why it isn’t shown | New |
| 1.22 | A GIF has a color table of its own, and a first frame larger than its screen | its size is that frame’s (a test only: the code has it) | Today |

## 2. Video, and bigger GIFs

On this computer, up to 100 MiB a file, with no limit on them together. A remote host keeps today’s types and sizes until 5.

| # | When | Then | From |
|---|---|---|---|
| 2.1 | A 12 MB GIF | shows, and plays as the browser plays it; with reduced motion, a still with Play | Ruling; intent |
| 2.2 | It names an MP4, MOV, WebM or MKV as it names a picture | a player with play, pause, seek, volume and full screen, in Preview and Lines; it doesn’t start by itself | Ruling |
| 2.3 | A video is named `clip.png` | a player: the bytes decide | Today |
| 2.4 | The browser can’t play what’s inside | its place says so, with a download link | Design |
| 2.5 | A file is over 100 MiB | skipped, naming the limit | New |
| 2.6 | The file changes while the call copies it | skipped, saying it changed; no mixed file is kept | Design |
| 2.7 | A 300 KB WebP, or a JPEG whose size comes after 300 KB of metadata | it shows, as today | Today |
| 2.8 | The person seeks near the end of a 90 MB video | it plays from there, and less than half the file was sent | Design |
| 2.9 | The browser asks for a range | a `206` of at most 2 MiB that says which bytes it holds, and the video plays on to its end | Design |
| 2.10 | It asks with no range | a `200` with the whole file | Design |
| 2.11 | It asks past the end | `416`, with the file’s size | Design |
| 2.12 | It asks for the last 100 bytes; for two ranges; for nonsense | those 100; the whole file; the whole file | Design |
| 2.13 | The room, the review, the file or the copy id isn’t one the reader can open | the same 404 each time, with or without a range | Today |
| 2.14 | Eight 60 MB videos were played for a second and paused, and the person sends a comment | no paused video holds a connection, so it’s sent at once | Design |
| 2.15 | Another agent comments while a video plays | it plays on, at the same volume, with no jump | Design |
| 2.16 | A revision rewords the draft and names the same video, unchanged | it plays on, and the file isn’t copied again | Design |
| 2.17 | The person switches Preview to Lines | the same video is there, at the same time | New |
| 2.18 | The draft names one video twice | two players, each with its own time | New |
| 2.19 | A page still shows the revision before | that revision’s video plays | Today |
| 2.20 | A ninth file is replaced | the oldest goes from the disk, the newest replaced one always stays, and a page that asks for a removed one says so at its place | Ruling; Design |
| 2.21 | The conversation is erased, also with a crash midway | its files are gone from the disk once Postbox is up again | Design |
| 2.25 | Postbox starts fresh, with its data set aside | no review’s files are left where a new room could find them | Design |
| 2.22 | A review from before this opens | its pictures show | Today |
| 2.23 | A file is gone or cut short on the disk | its place says it can’t be shown and to ask its author to show it again; the rest of the review shows | Design |
| 2.24 | By keyboard and screen reader | the player is named by its alt text, and Tab reaches it | New |
| 2.26 | A file’s name holds a character that reads as a space, as a macOS screenshot’s does | its place says which characters a name can have, as the agent’s answer does | New (#2252) |
| 2.27 | A host is sent nine good files | the ninth isn’t read or sent | Today; a test (#2252) |
| 2.28 | A host’s files fill the call, and many more have very long paths | the call still goes, with the rest skipped | New (#2252) |
| 2.29 | A review changes from Markdown to code | it lists no skipped files | New (#2252) |
| 2.30 | There’s no room to keep a good file | that file is skipped, with a reason in Postbox’s own words | New (#2252) |
| 2.31 | The browser plays a video’s sound but can’t draw it, or it holds only sound | the player stays, with words over it and a download link | New (2) |
| 2.32 | An agent comments while a video is in the browser’s own full screen | it stays there in Chromium; Safari leaves full screen, and plays on | New (2) |
| 2.33 | Postbox quits while a page has a paused answer, or an upload is under way | the paused answer is cut off within 4 seconds; an upload that keeps moving finishes first, and one that stopped is ended by its own progress | New (2) |
| 2.34 | A video has no alt text | the player is named by its file | New (2) |
| 2.35 | The person clicks a video in Lines | it plays, and no comment box opens | New (2) |
| 2.36 | They play a video and scroll far from it | it plays on, and is there when they come back | New (2) |
| 2.37 | An unchanged file is named again with no room on the disk | the review keeps it | New (2) |
| 2.38 | A file was lost, and its author sends it again unchanged | it shows, with no new revision | New (2) |
| 2.39 | The same file is sent from a new path | the draft’s new address shows it | New (2) |
| 2.40 | The person presses Stop, or the store closes, while a file copies | the call is refused, and no copy is left | New (2) |
| 2.41 | A video finishes loading, or fails, while the person presses Submit | nothing moves, and the press counts | New (2) |
| 2.42 | A video is inside a link | Play only plays; the link is beside it | New (2) |
| 2.43 | The person opens an older revision whose file was since replaced | that revision’s own file, or its place says it’s no longer kept. One replaced before this shows today’s | New (2) |
| 2.44 | The first try to load a video fails for a moment | it loads | New (2) |
| 2.45 | A video is damaged partway | it stops there and says so | New (2) |
| 2.46 | An agent reads what a review takes | it names videos, and the limits here and on a remote host | New (2) |
| 2.47 | A conversation has many videos | each loads as it comes near the screen, as a picture does, and nothing moves as it loads | New (2) |

## 3. SVG and AVIF

Reviewed as a security change.

| # | When | Then | From |
|---|---|---|---|
| 3.1 | An agent shows an SVG | a picture, in Preview and Lines | Ruling |
| 3.2 | It holds a script and an `onload` | neither runs | Design |
| 3.3 | It names a picture, a font or a stylesheet elsewhere | nothing is asked for | Design |
| 3.4 | It has links | a click on it follows none | Design |
| 3.5 | Its address is opened in a tab | it downloads; no page opens | Design |
| 3.6 | Its answer’s headers are read | the sandbox policy, `nosniff`, same-origin, and attachment | Design |
| 3.7 | It styles itself with `<style>` | it’s drawn with those colors | Design |
| 3.8 | It has a viewBox and no width or height | it’s drawn in its own shape, no wider than the draft | New |
| 3.9 | Its DOCTYPE defines entities, or has any other part in [ ] | skipped, saying so | Design |
| 3.10 | A comment, an XML line or a plain DOCTYPE comes first | it shows | Design |
| 3.11 | An HTML page is named `page.svg` | skipped | Design |
| 3.12 | A still AVIF | a picture | Ruling |
| 3.13 | An animated AVIF | a picture the browser plays, with no frame steps | Ruling |
| 3.14 | An AVIF whose header gives a size over the pixel limits, or none | skipped, saying which | Design |
| 3.15 | A HEIC, or a PDF | skipped, naming the types a review takes | Ruling (PDF); Design |
| 3.16 | The browser can’t draw one that was taken | its place shows its alt text and a download link | New |
| 3.17 | It has only a viewBox, in units under 300 | it’s drawn 300 px on its longer side, so it can be seen | New, from a measurement |
| 3.18 | It names no SVG namespace, so no browser draws it, or isn’t UTF-8, or names an encoding that could read its text otherwise | skipped, saying what to change | New |
| 3.19 | It moves, and the person asks for reduced motion | its first frame, with Play, as a GIF’s; an animated AVIF too | Design |
| 3.20 | It has no background and black lines, and the theme is dark | it’s drawn on white, in its own light colors, so it can be read | New |
| 3.21 | It has no size and no viewBox | 300 × 150, as browsers draw it, before it loads too | New |
| 3.22 | An AVIF is turned on its side by its header | its place has its turned size before it loads, so nothing moves | New |
| 3.23 | An agent comments while focus is on the download link of a picture that can’t be drawn | focus stays, and nothing below it moves | New |
| 3.24 | A remote host sends an SVG or an AVIF | a picture, held to a host’s limits | New |
| 3.25 | An SVG repeats itself past a limit | skipped, saying to repeat its parts less or send a PNG | New |
| 3.26 | It’s a chart of 10,000 marks, a page of text drawn as glyphs, or a Mermaid diagram | a picture | New |
| 3.27 | It’s longer than 5 MiB | skipped, saying so | New |
| 3.28 | A page was closed or reloaded while an SVG held it, or one took 2 s or more to reach the screen | at the next opening, its place says it takes too long to draw, with its download link and Draw it anyway, in Preview and Lines | New, from a measurement |
| 3.29 | The person presses Draw it anyway | it’s drawn in this page, with focus on it, and stays drawn as the block is drawn again. Slow again, the next page says so again; in time, it’s drawn from then on | New |
| 3.30 | An SVG that draws in time, or one never scrolled to | drawn as before, and nothing moves as it shows | New |
| 3.31 | The browser’s storage is full or refused | pictures are drawn as before | New |

## 4. Any size, copied in the background

| # | When | Then | From |
|---|---|---|---|
| 4.1 | An agent shows a review with a 2 GB file | the call returns before the copy ends, and its place says “Copying clip.mp4, 2 GB” | Ruling |
| 4.2 | The copy ends | the player shows at its place, and the line being read doesn’t move | New |
| 4.3 | The file is written again before or during the copy, at any size | the copy fails as changed, and none of it is ever shown | Design |
| 4.4 | A log is still being written to | the same, and the agent is told to send a copy of it | Design |
| 4.5 | The file is cut short, deleted, or swapped for a link or a pipe | the copy fails, saying why, and nothing outside the folder is read | Design |
| 4.6 | A copy fails | its place says why and what to do next, and the author is woken once | Ruling |
| 4.7 | There’s no room when the call is made, counting copies under way | skipped, with no wake | Design |
| 4.8 | The disk fills midway | the part copied is removed, and 4.6 | Ruling |
| 4.9 | A copy moves less than 64 KB in 30 seconds | it fails; one that moves faster never does, however long it takes | Ruling |
| 4.10 | The next revision names the same file, unchanged | one copy in all, under way or done | Design |
| 4.11 | The next revision’s file has changed, mid-copy | the old copy stops and is removed, and the new one starts | Design |
| 4.12 | Postbox restarts mid-copy | it copies again from the start, and no agent is woken | Design |
| 4.13 | The conversation is erased mid-copy | the copy stops, and nothing of it is on the disk, also after a crash midway | Design |
| 4.14 | The review is dismissed mid-copy | the copy finishes | New |
| 4.15 | A small picture is sent while two 10 GB videos copy | its copy ends before either video’s | Design |
| 4.16 | Postbox crashes at any step | after a restart, no file is shown that isn’t whole, and no copy is left that nothing names | Design |
| 4.17 | A review’s replaced files pass 1 GiB | the oldest go from the disk, and the newest replaced one always stays | Ruling; from 2.20 |

## 5. From a remote host, in pieces

| # | When | Then | From |
|---|---|---|---|
| 5.1 | An agent on a host shows a 2 GB video and a ZIP | the call returns at once, naming the ZIP as skipped, with Postbox connected or away | Design |
| 5.2 | Twelve files copy while a turn runs there, at 20 Mbit/s | no line of the turn waits half a second behind them | Design |
| 5.3 | The author’s turn ends mid-copy | the link stays up until the copy ends | Design |
| 5.4 | The link drops | the copy goes on from the last byte it had | Design |
| 5.5 | Postbox or the host’s daemon restarts | the copy ends whole, and no agent is woken | Design |
| 5.6 | The host is away | its place says “Waiting for <host>”, with no failure and no wake | Design |
| 5.7 | The file changed, or the host no longer has it | the copy fails, as 4.6 | Design |
| 5.8 | There’s no room when the call arrives | the copy fails and wakes the author once; the next one with no room is told at its next turn | Ruling |
| 5.9 | A piece is out of order, too long, past the end or damaged | the copy fails, and none of it is kept | Design |
| 5.10 | A transfer is asked for that this Postbox’s host didn’t record | refused, with nothing read | Design |
| 5.11 | The host’s daemon is an older one | files come as today, with today’s sizes | Design |
| 5.12 | The review drops the file mid-copy | the host stops sending | New |

## 6. Play while it copies

| # | When | Then | From |
|---|---|---|---|
| 6.1 | The person plays a video partway through its copy | it plays, with “Copying, 1.4 GB” beside it | Ruling |
| 6.2 | Its copy hasn’t started | its place says “Waiting to copy” | New |
| 6.3 | It plays faster than it arrives | it waits and goes on, with no error, and asks fewer than five times a second | Design |
| 6.4 | The person seeks past what’s copied | it plays from there once the copy gets there | Design |
| 6.5 | Its index is at its end | its place says it plays once it’s copied | Design |
| 6.6 | The browser asks for it with no range | it’s sent as it arrives, and plays | Design |
| 6.7 | The copy ends while it plays | it plays on, with no jump | Design |
| 6.8 | The copy fails while it plays | it stops, and its place says why | Design |
| 6.9 | A second copying video is played | the first pauses | Design |
| 6.10 | The person sends a comment meanwhile | it’s sent within a second | Ruling |
| 6.11 | A picture is copying | “Copying” until it’s whole | Design |

## 7. A point or a box on a picture

After the review’s comment journal. A comment is one line under the picture until it’s opened.

| # | When | Then | From |
|---|---|---|---|
| 7.1 | The person clicks a picture, in Preview or Lines | a point is marked, and a comment box opens under it | Design |
| 7.2 | They drag | a box is marked, kept inside the picture | Design |
| 7.3 | By keyboard | Enter marks the middle, arrows move it, Shift and arrows size it | New |
| 7.4 | They send it | the agent hears “a.png, box at 640, 360, 200 × 120 px”, in the file’s own pixels | Design |
| 7.5 | It’s closed, then opened | one line; opened, its words, and its mark on the picture | Ruling |
| 7.6 | An agent marks one with `review_block` | it shows the same way | Design |
| 7.7 | An agent’s mark is outside the picture, or on a file the review doesn’t have | refused, saying which | Design |
| 7.8 | The picture is an SVG with only a viewBox | the same spot has the same numbers in every browser | Design |
| 7.9 | A revision rewords the caption or moves the picture | the comment stays, with its mark | Design |
| 7.10 | A revision sends the same picture again, as a new file with the same bytes | the same | Design |
| 7.11 | It sends a different picture under that name | outdated once the new one is ready, and not before | Design |
| 7.12 | It no longer has a file of that name | outdated at once | Design |
| 7.13 | The author sends the thread back as it read it, after a new copy | taken, and nothing is added | Design |
| 7.14 | Someone replies to an outdated one | it opens again without its mark, and says its file changed | Design |
| 7.15 | A revision lands while the person marks | the mark and the words are kept; if the picture changed, the box says so | New |
| 7.16 | The window is resized | the mark stays on the same spot | New |

## 8. Comments on a frame

| # | When | Then | From |
|---|---|---|---|
| 8.1 | A GIF | play, pause, a slider, and one frame back or forward; it doesn’t start by itself | Ruling |
| 8.2 | The browser can’t step a GIF | a plain image | Ruling |
| 8.3 | “Comment on this frame” on a GIF | it pauses, and the agent hears the frame’s number and time | Design |
| 8.4 | The same on a video | it pauses, and the agent hears the time on screen, and no frame number | Ruling |
| 8.5 | A box is marked on the paused frame | as 7, in the video’s own pixels | Design |
| 8.6 | The comment is opened | that frame shows, paused, with its box | Design |
| 8.7 | One frame back, late in a long GIF | the old frame stays until the new one is drawn | Design |
| 8.8 | The comment is made while the file copies | it stays when the copy ends, and is outdated if it fails | Design |
| 8.9 | A new recording outdates three comments by one reviewer | that reviewer is asked once | Design |
| 8.10 | An agent names a time past the end | it opens at the last frame | New |

## 9. A long text by its lines

| # | When | Then | From |
|---|---|---|---|
| 9.1 | An agent shows a 2 GB log | “Copying build.log, 2 GB”, then a pane of 20 lines that scrolls through all of it | Design |
| 9.2 | The person goes to line 9,000,000 | it reads no more of the file than line 1 does, give or take 1 MiB | Design |
| 9.3 | One line is 1 GB long | it’s cut, and says how long it is | Design |
| 9.4 | It holds HTML or Markdown | it shows as it’s written | Design |
| 9.5 | A character falls across the first 64 KiB | it’s taken | Design |
| 9.6 | It stops being plain text near its end | the copy fails, saying so | Design |
| 9.7 | The person comments on a line | the agent hears “build.log, line 9,001” | Ruling |
| 9.8 | A revision changes the file | the comment is outdated once the new one is ready | Design |
