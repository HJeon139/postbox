# A review’s media: GIF, video, SVG and large files

Part of [the architecture](../architecture.md). A review block is a draft that agents and the person comment on, with recordings and pictures as evidence. This says how Postbox takes, keeps and plays those files, and how a comment points into them (#2219, #2220). Its boundaries are in [security-boundaries.md](security-boundaries.md), “A review’s media”.

**Status.** Approved, 12 December 2026. Built: a bad file is skipped (1), video and bigger GIFs (2), and SVG and AVIF (3), below in “Built so far”. The rest is proposed. *Measured* means that day, on a Mac, in Chromium 156 and WebKit 27.2; Firefox wasn’t tested. The cases to test are in [review-media-cases.md](../review-media-cases.md).

## Built so far

From an agent on this computer, a review takes up to 8 files (`LIMITS.appFiles`), each a PNG, JPEG, GIF, WebP, AVIF, SVG, MP4, MOV, WebM or MKV of at most 100 MiB (`REVIEW_FILES`, `shared/limits.mjs`), with no limit on them together. From a remote host, pictures of at most 5 MiB, 20 MiB together, inside the tool call (`REVIEW_IMAGES`, `server/remote/host/broker-files.mjs`).

```mermaid
flowchart LR
  A["blockFiles: is it the file the review has?"] -->|"same name, size and hash"| K["Kept, with nothing written"]
  A -->|no| S["reviews/staged/: copied whole, hashed, synced"]
  S --> H["placeAhead: renamed into item.files/ and synced, before the step that writes the item"]
  H --> P["place: in that step, finds them there"]
  K --> I["The item"]
  P --> I
  I --> T["tidy, once that’s on disk: copies the item no longer names go"]
```

- **The copy is made during the call** (`server/review-copies.mjs`), in `reviews/staged/`, which a start empties. Eight of 56 MB took 0.7 seconds (*measured*).
- **Then it’s placed, before the tick that writes the item** (`placeAhead`): renamed into the folder of the item that will name it, a show’s item id chosen with its files, and that folder synced, all off the server’s thread, since a busy disk took seconds over a sync and every conversation waited (#2602). The tick finds them there and syncs nothing; where placing ahead failed, it places them itself, as before, and says why it can’t. A copy waiting to be named is one `tidy` leaves, and a conversation that’s gone gets no folder made again.
- **A crash before the item is written** leaves copies nothing names. Beside a review’s other copies, the review’s next update removes them, or the erase of its conversation. In the folder of a show whose item was never written, the next start removes them, but not a Retry, when a call may be placing, and not in a data folder whose log once lost a record, where the item may be what was lost. A refused call’s copies go when it settles, and the folder made for them once it’s empty.
- **What the person has seen** is a file’s name, its path in the draft and its bytes. Only a change of those is a revision. A lost copy goes back under its own id, and is written in place.
- **An update may change only the files** ([#2746](https://github.com/HJeon139/postbox/issues/2746)): `update_block { block: { id, files } }`, with `type` and `version` or without them, keeps the review’s text and makes a revision if the files differ (`updateKind`, `shared/block-updates.mjs`). With no type, it’s judged by the block it names (`blockFiles`, `server/review-files.mjs`), so a block that isn’t a review is still refused files. A host’s daemon can’t know that block, so it reads the files and leaves the judging to Postbox (`inlineReviewFiles`, `server/remote/host/broker-files.mjs`). `update_block`’s schema offers `{ id, files }` as a form of its own, with `show_block`’s schema of a review’s files (`updatedBlock`, `shared/block-json-schema.mjs`), or a client that checks a call against it refuses this one.
- **After the files are read,** the call asks again whether its turn still runs and the store is open: a Stop or an outage during a long copy refuses it.
- **An older revision’s files:** an entry of `past` names them by name, path and SHA-256, only where the next one’s differ, as its title is kept.
- **An SVG’s size is read from its first element** (`server/svg-check.mjs`), and is the one it’s drawn at: its own, or its viewBox’s, made at least 300 px long, as one with units of its own can be 1 × 1. With neither, it’s 300 × 150, as browsers draw it. At most 8,192 px on a side, in its shape, since its size costs the browser nothing.
- **The check reads an SVG as a browser does,** or an entity gets past it: a comment ends after `<!-->`, not in it, and an XML line can name only an encoding whose ASCII is ASCII. WebKit read one in ISO-2022-JP otherwise (*measured*).
- **An SVG that repeats itself past a limit is skipped** (`server/svg-copies.mjs`). The check reads the whole file, as a browser reads it, and adds up what its references draw (`use`, patterns, markers, masks, clip paths and filters, in attributes and in styles). Any SVG can draw about 10,000 small copies, and one with a longer file up to three times that, so a chart of 10,000 marks is taken. One longer than the 5 MiB that’s read is skipped too.
- **An SVG is drawn on white in both themes:** most have black lines and no background, which the dark theme hid (*measured*).
- **A picture that takes too long to draw holds the page once** (`app/js/md-slow.mjs`). Some SVGs take seconds to draw, and a page that holds for that long gets closed. So each SVG, in Markdown or an image block, is noted in the browser’s storage before it can be drawn: it’s laid out at its size but out of sight until it has loaded, whatever its natural size, and is in view. The note is removed once the picture reached the screen within 2 seconds of the start of the frame that draws it, so work the page did before that frame isn’t counted, and time the page was hidden isn’t either. Chromium draws off the page’s own thread, so its frames go on while the screen waits (*measured*, 17 December 2026: 106 frames in a 1.75-second hold), and Element Timing says when the picture reached the screen. WebKit holds the page’s own frames, so the next frame says when there. A note still there at the next opening puts in the picture’s place its download link and Draw it anyway. Pictures drawn in one slow frame share its time, so each is a suspect, and the next page draws each suspect in a frame of no other picture’s: only one that’s slow alone is held. No picture stays out of sight: 2 seconds after it was first in view, one still held is shown as it is, untimed and with nothing noted. An SVG is known by a review’s own check or by an address ending in `.svg`; an image block’s picture from another origin under another name isn’t guarded, since the page can’t read a cross-origin answer’s type. Not caught: a picture that takes too long to draw below its first screen, since it’s timed on its first paint in view.
- **An AVIF’s size is the largest its header gives** (`server/avif-check.mjs`), turned on its side if it says so, and each is held to a picture’s limits. A header that lies is little risk: one that said 8 × 8 for 16,000 × 16,000 was drawn at 8 × 8, in 0.4 seconds at most (*measured*).
- **A large SVG holds up the page while it’s read:** 20 MiB of shapes for 0.9 seconds in Chromium and 1.4 in WebKit, 50 MiB for 2.4 and 3.8 (*measured*). Pull request 4, which takes any size, has to decide what one past 5 MiB does.
- **Six things here are simpler than the design below,** each until the pull request that needs the rest: no source record and no `state` (4), the check in `server/media-check.mjs` (5 moves it to `shared/`), the type checked once on the open file, whose size and times are compared before and after, up to 5 MiB of a file read at once to tell what it is, and replaced files kept by number alone, since eight of 100 MiB can’t pass 1 GiB (4).

## Decisions

The owner:
- **10 December 2026:** GIF, video and SVG are taken, streamed so very large files play, with playback controls, and comments on a frame and on a line.
- **11 December 2026:** a file plays while it copies. A failed copy, a full disk included, wakes the author. A GIF the browser can’t step is a plain image. AVIF and Matroska are taken; PDF isn’t. Files of old revisions are cleaned up.
- **12 December 2026:** comments sit in the draft, one line each until opened, not in a column beside it.
- **12 December 2026,** also: a comment on a video carries a time and no frame number, and an animated AVIF is a plain picture with no frame steps. When a host’s files keep failing for want of room, the first failure wakes the author, and the later ones wait for its next turn until a copy succeeds.

## The parts

```mermaid
flowchart LR
  A["An agent’s folder, here or on a host"] --> K["The check: what each file is, by its bytes"]
  K -->|not taken| N["Skipped: the agent’s answer and the file’s place say why"]
  K -->|taken| C["The copy, in the background"]
  C --> F["The review’s own folder, one file per copy"]
  F --> R["The route, at most 2 MiB a range"]
  R --> P["The page: player, picture or lines"]
  M["A comment’s mark"] --> P
```

## The check

`media-check.mjs` decides what a file is from its bytes, never its name. It goes to `shared/` with 5, because a host’s install can’t carry the rest of `server/` (`hostFiles`, `server/remote/install-bundle.mjs`).

| Type | Known by | Drawn as |
|---|---|---|
| PNG, JPEG, GIF, WebP | as `server/image-check.mjs` does today | a picture |
| MP4, QuickTime | an ISO media file: `ftyp` first, with a video brand ([ISO 14496-12](https://www.iso.org/standard/83102.html)) | a video |
| WebM, Matroska | an EBML header naming `webm` or `matroska` ([RFC 8794](https://www.rfc-editor.org/rfc/rfc8794)) | a video |
| AVIF | an ISO media file with an `avif` or `avis` brand ([AVIF](https://aomediacodec.github.io/av1-avif/)) | a picture |
| SVG | UTF-8 whose first element is `svg` in the SVG namespace, with no part in [ ] in its DOCTYPE, where entities are defined, that doesn’t repeat itself past a limit | a picture, through `<img>` only |
| Text | UTF-8 with no NUL byte, once nothing above claims it | numbered lines |

- **It reads 64 KiB,** and knows the file’s true length. It reads a picture on, up to 5 MiB, until its size is found: today’s check, given only 64 KiB, refused a WebP and a JPEG it takes whole (*measured*).
- **Pictures keep today’s size limits** (`reviewImageSide`, `reviewImagePixels`). A GIF’s size is its screen grown to its first frame, and a JPEG has one frame header before its scan. An AVIF is held to them by the image and track sizes in its header.
- **Text:** a PDF, or an SVG the check refuses, is skipped even when it’s plain UTF-8. The rest is checked as it’s copied, so a character cut at 64 KiB is no error.
- **The browser decides what it can play:** WebKit refused H.264 in Matroska, which Chromium played (*measured*). A file it can’t play says so at its place, with a download link.

## One bad file is skipped

A file that’s missing, outside the agent’s folders, badly named, of no type above, over a limit, or too big for the disk is skipped, and the review shows with the rest. The tool’s answer says which and why, and so does its place in the draft, beside its alt text. The item keeps them in `skipped: [{ name, ref, why }]`, cut to 100, 200 and 200 characters. Each `why` says what to do next. A change in skipped files alone isn’t a revision.

## Where files live

The review owns its files. Each is kept at `reviews/<thread id>/<item id>.files/<copy id>` in the data folder, beside the review’s comment journal, and goes with the review. The copy id is 128 random bits. Files are `0600` in folders made `0700`, source records too, as the journal is. Nothing counts references, and the state keeps no list of media.

- **The item’s record** is `{ name, ref, copy, size, type, state, sha256?, width?, height?, why? }`, with `state` one of `copying`, `ready` or `failed`. It changes by `item.patch`: an older Postbox can’t replay a new event type (`server/store-format.mjs`).
- **The source record,** the real path with its device, inode, size and modified time in nanoseconds, is a small file beside the copy. It never enters the state, so it never reaches a page.
- **An unfinished copy** also has a marker in `reviews/copying/`, naming its thread and item. A restart reads that folder alone and starts each again.
- **Old revisions’ files:** the newest 8 replaced files stay (`reviewPastFiles`), up to 1 GiB, the newest always. The rest are removed after the commit that drops them or, after a crash, at the review’s next write.
- **Erasing a conversation and a fresh start** clear the folder by the rules of [review-threads.md](review-threads.md) (“When something fails”, “Existing rooms”). The pull request that keeps older revisions’ texts builds them, before any of these.
- **Files from before this** stay in the blob store (`server/blobs.mjs`).

## The copy

```mermaid
sequenceDiagram
  participant A as The author
  participant P as Postbox
  participant F as The review’s folder
  participant V as The page
  A->>P: show_block or update_block, naming files
  P->>P: check each file, and the room for it
  P->>F: source record and marker
  P->>V: the item: each file copying
  P-->>A: shown, and any file skipped, with why
  P->>F: the bytes
  alt the source is unchanged after the last byte
    P->>F: sync the file
    P->>V: ready
  else changed, stalled, gone or no room
    P->>F: remove the copy
    P->>V: failed, and why
    P->>A: one wake, saying why
  end
```

- **The source must stay the same.** The whole source record is compared when the copy opens the file and again after the last byte. Without that, a file rendered again mid-copy was stored half old, half new, as whole (*measured*). So a log still being written fails too.
- **It opens a file as today:** inside the agent’s folders, never through a link swapped in or waiting on a pipe (`agentFile`, `server/agent-files.mjs`). The type is checked again on the bytes copied. A hard link in the folders to a file outside them is read, as any file there is ([#828](https://github.com/HJeon139/postbox/issues/828)): the boundary is the folders’ paths, not where a file’s bytes first came from, since a hard link has no path outside to check, and the agent runs as the same user and could copy that file in. An app’s `codePath` and data files, and `write_asset`’s `path`, open the same way, so the same holds for them.
- **The two with the least left run, for each agent;** larger ones pause between chunks, so a screenshot never waits behind recordings.
- **It’s held to progress, never to total time:** 64 KB every 30 seconds once it starts, as an upload is (`BODY_PROGRESS`, `server/http-server.mjs`).
- **Room is checked during the call,** counting what other copies still have to write and the 1 GB Postbox keeps free (`DISK_RESERVE`, `server/disk-room.mjs`). A file that doesn’t fit is skipped in the answer, and the author isn’t woken. So a full disk can’t wake it in a loop.
- **A copy that fails later wakes the author once,** by a new entry source, Copy failed ([rooms-at-scale.md](../rooms-at-scale.md), “What an entry is”). It starts that one turn and no other: the author hears of the file again only if it shows it again. A copy’s end changes the item through the review’s own queue ([review-threads.md](review-threads.md), “A write”).
- **The same file named again,** by its source record, isn’t copied again, and a copy under way goes on. A changed one starts a new copy and cancels the old.

Copying 2 GiB took 2.0 seconds, hash and sync included (*measured*), so waiting mostly matters for hosts.

## From a remote host

Postbox pulls the files from the host’s daemon ([remote-hosts.md](remote-hosts.md), “Postbox and the daemon”).

- **The daemon checks,** records each file’s source under a transfer id, and queues the call. The shim’s answer, today its own words alone (`queuedText`, `server/remote/host/shim-link.mjs`), names the files skipped.
- **Room can only be checked when the call reaches Postbox.** With none, the copy fails and wakes the author. Until a copy into that review succeeds, it hears of the next ones at its next turn.
- **One chunk of 256 KiB is in flight for the whole link,** however many files copy, since the link is one ordered pipe. At 20 Mbit/s that holds up a running turn’s words for 0.14 seconds; 16 MiB would for 9 (*calculated*).
- **A chunk is taken only** for the transfer and offset asked for, in strict base64, and never past the recorded size.
- **An unfinished copy keeps the link open,** after the author’s turn too (`isNeeded`, `server/remote/hosts-links.mjs`).
- **A dropped link goes on from the last byte stored.** A host that’s away shows “Waiting for <host>”: no failure, no wake. The host keeps a transfer 7 days by default (`logRetention`, `shared/remote-settings.mjs`).
- **Postbox never names a path to a host,** only a transfer it recorded, bound to this Postbox.
- **An older daemon’s files,** sent inside the call, are still taken.

## The route

The route finds a file by its name and `?copy=<id>` on the item, never by a path. Who may read it doesn’t change, and every miss is the same 404.

- **A range gets at most 2 MiB** in a `206` that says what it holds ([RFC 9110](https://www.rfc-editor.org/rfc/rfc9110#name-206-partial-content)), and the browser asks for more. Both played this way. Without the limit, paused videos held Chromium’s connections, and a send waited up to 13.5 seconds; with it, milliseconds (*measured*).
- **A request with no range gets the whole file,** streamed. WebKit asks for WebM so (*measured*).
- **The edges:** a range past the end gets `416`; `bytes=-N` gets the last N bytes; several ranges, or one that can’t be read, get the whole file.
- **Headers:** the checked type, `nosniff`, `Cross-Origin-Resource-Policy: same-origin`, `Content-Security-Policy: sandbox; default-src 'none'`, and the copy id as `ETag`. One still copying is `no-store`. Only the table’s types are served.

**A picture in the draft reaches its file only by an exact key** ([#780](https://github.com/HJeon139/postbox/issues/780), [`shared/markdown-inline.mjs`](../../shared/markdown-inline.mjs)). Its address must equal the file’s name or its kept ref byte for byte, with no decoding or tidying, and the whole address with any title after it is looked up too, since a name may hold a space. The URL drawn is the item’s route, built by the page from the stored record, never from the draft’s text. A skipped file’s place says why, after its alt text (“One bad file is skipped”).

**SVG** can hold script. It’s drawn only through `<img>`, where a browser runs none and loads nothing it names ([SVG Integration](https://www.w3.org/TR/svg-integration/#secure-animated-mode)), and served with `Content-Disposition: attachment`, so opening its address downloads it. Both held in both browsers, and its own styles still drew (*measured*).

## On the page

- **Video** uses the browser’s own controls and never starts by itself. Its box never changes size, 16:9 and up to 800 px wide with the picture fitted inside, and any words about it are drawn in it: taking the video’s shape once it loaded moved Submit under a press, which was lost (*measured*). In a link, it goes before the link. Postbox adds a step of 1/30 second each way and “Comment on this frame”. Over 100 MiB, it loads nothing until it’s played.
- **A file that can’t be shown** says whether Postbox no longer has it or the browser can’t play it, which a browser’s own error doesn’t tell, so the page asks the route for its first byte. One that failed before its metadata was in is tried once more. Chromium plays the sound of a video it can’t draw with no error, so one that’s 0 × 0 keeps its player, with words over it (*measured*).
- **With reduced motion,** a GIF, an animated WebP, PNG or AVIF is a still with Play ([`intent.md`](../intent.md), “Reduced motion stops every animation”).
- **A GIF** plays as the browser plays it until frame comments land. Then `ImageDecoder` ([WebCodecs](https://www.w3.org/TR/webcodecs/#imagedecoder-interface)) draws it on a canvas, with play, pause, a slider and steps. Without it, the GIF stays a plain image. The page sums the frames’ delays for a time, since WebKit’s decoder gives 0 (*measured*). A step back can take a second (*measured* at frame 180, 720p), so the old frame stays until the new one is ready.
- **A player outlives a re-render.** Today a comment replaces the whole block (*measured*), which would stop a video. So the page moves each player, known by its copy and place in the draft, into the new block in the same task. Moved so, a video played on; in a later task, it stopped (*measured*). `moveBefore` keeps the browser’s own full screen too. WebKit has none, so Safari leaves its full screen, and plays on.
- **Nothing loads as a block is drawn.** A player’s address waits in `data-src` until it’s known that none is there to move in, and the player comes near the screen, as a lazy picture does.

## Playing while it copies

The route serves the bytes written so far.

- **An answer waits until it has 1 MiB to send,** or all that was asked for. Sending whatever had arrived made 441 requests in 12 seconds in Chromium, and waiting 12 (*measured*).
- **A request past what’s copied waits** for the copy, and ends if it fails or stalls. One with no range is sent as the bytes arrive; WebKit played WebM so (*measured*).
- **A file whose index is at its end,** as many recorders write MP4, can’t play until it’s copied. Its place says so.
- **One copying file plays at a time,** since a waiting answer holds a connection, and its copy doesn’t pause.
- **Everything but video and a stepped GIF** shows “Copying” until it’s ready.

## Comments on a place in a file

A comment’s anchor gains `media`. It never changes once made, so a thread its author sends back is always recognized:

```js
media: {
  name, copy,   // the file, and the copy it was made on; for a file from before, its SHA-256
  t?,           // a video’s or a GIF’s time, in ms
  frame?,       // a GIF’s frame number only
  line?,        // a text’s line
  region?: { x, y, w, h, width, height },  // in the file’s own pixels; a point has w and h 0
}
```

- **Where it sits:** on the line of the draft that names the file, the nearest if several do. While the review has a file of that name, rewording its caption keeps the comment, which the line rule alone would outdate (`places`, `shared/review-follow.mjs`; *measured*).
- **When it’s outdated:** when the review no longer has a file of that name; when a new copy is ready and its SHA-256 differs from the last ready one’s; or when the copy it was made on fails or is canceled. Until then it stays open. Each reviewer it outdates comments of gets one Re-review entry.
- **An SVG’s size** is its width and height in px, or else its viewBox’s, as it’s drawn (“Built so far”). Browsers disagree on the second kind (267 × 150 and 266 × 150, *measured*), so theirs isn’t used. One with neither is 300 × 150 in both.
- **Agents** hear “clip.mp4 at 0:10.400, box at 640, 360, 200 × 120 px”, and mark with `review_block`.

**Regions on a diagram** (#2220) need a sheet of their own, later: a diagram isn’t a file, and its units are its drawing’s.

**A long text** is a pane of 20 lines that asks the route for pages of at most 2,000 lines and 1 MiB. The copy writes an index beside the file: the offset of every 1,024th line, and of any line starting over 1 MiB after the last entry. A line over 64 KiB is cut, saying its length.

## The pull requests

1. **One bad file is skipped.**
2. **Video and bigger GIFs,** on this computer, up to 100 MiB, copied during the call.
3. **SVG and AVIF,** reviewed as a security change.
4. **Any size, copied in the background.**
5. **From a remote host, in pieces.**
6. **Play while it copies.**
7. **A point or a box on a picture.** It brings the whole `media` anchor, and waits for the review’s comment journal.
8. **Comments on a frame.**
9. **A long text by its lines.**

Four **can’t be reverted once released,** only fixed forward. An older Postbox would find files missing (2), copies that never end (4), host calls with no bytes in them (5), and marks it can’t read (7). 2, 4 and 7 change what a stored event means, so each raises `DATA_FORMAT` by one (2 made it 3); 5 raises `PROTOCOL_VERSION`. 4 lands after comments move to the journal, whose queue it needs.

## Alternatives

- **One shared store with reference counts:** saves a second copy of the same bytes, but a wrong count loses or leaks a file.
- **Cloning the file:** 1.2 seconds for 2 GiB with Node, little less than a copy (*measured*).
- **SVG inlined or rasterized:** inlining runs its script, and rasterizing needs a dependency.
- **Frame numbers for video:** many recordings have no steady rate, so a number would be a guess.
- **Stepping an animated AVIF:** a large parser for a rare format.
- **A warning as the disk fills:** none. The owner decided on a line in Settings that says how much disk Postbox uses and how much is free, for everything in the data folder ([disk.md](disk.md), “How much Postbox uses”; #2230).

## Revisit when

- Firefox is tested and doesn’t accept an answer shorter than it asked for.
- A copy from a fast, distant host is slowed by the one 256 KiB chunk.
- People often wait for an index at a file’s end: copy it first.
