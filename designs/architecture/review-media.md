# A review’s media: GIF, video, SVG and large files, streamed

Part of [the architecture](../architecture.md). How a review block takes, stores, serves and plays the files an agent names for it, and how a comment points at a frame, a point or box of a figure, or a line of a long file. It is the architecture decision that [review-experience.md](../review-experience.md), “Media”, asks for before stage 5’s code lands: #2219 (media) and #2220 (regions on a figure). The boundaries it changes are summarized in [security-boundaries.md](security-boundaries.md), “A review’s media”.

**Status.** Proposed, 11 December 2026. Nothing here is built. The owner decided what it serves on 10 December 2026: “Support data streaming to support very large videos and objects. Allow playback controls and comments on frame and line. GIF, Video, and SVG are supported.” (review-experience.md, “Decisions”, records it as its fourth.) The owner answered this design’s four questions on 11 December 2026 (“Decided”).

## Decided

The owner, 11 December 2026, on #2227:
1. **Play while copying: yes.** A large recording, from a remote host especially, starts playing before its copy is whole (“Playing while it copies”).
2. **A failed copy wakes the author,** as below. And, in the owner’s words: “a full disk is a much bigger concern. Consider warning as files and worktrees pile up to have some mechanism to clean up deprecated files from previous revisions.” So a review’s files that nothing keeps are removed, and the person sees the disk filling before it’s full (“Disk: what piles up, and what clears it”). Worktrees and attachments are #2230.
3. **A GIF without `ImageDecoder`** plays as a plain image, with no frame controls (“Playback”).
4. **Types:** AVIF and Matroska are taken now; PDF stays out (“Which files a review takes, by their bytes”).

## What is true today

- **A review takes up to 8 files** (`LIMITS.appFiles`), each PNG, JPEG, GIF or WebP, read by its bytes in `server/image-check.mjs`, which says why SVG never passes: it can carry script.
- **Each file is read whole into memory,** up to 5 MiB (`reviewImageBytes`), and a revision’s files up to 20 MiB together (`reviewImagesBytes`), then stored in the blob store (`server/review-files.mjs`). An image is at most 8,192 px on a side and 32 megapixels (`reviewImageSide`, `reviewImagePixels`, `shared/limits.mjs`), which keeps a small file from decoding to a huge bitmap.
- **An agent on a remote host sends its files inside the tool call,** as base64 in one line of the host link (`server/remote/host/broker-files.mjs`), which is why show_block’s description says “about 12 MB together from an agent on a remote host” (`shared/mcp-tools.mjs`).
- **One file refused refuses the call,** and the review isn’t shown (`storeReviewFiles` throws).
- **The route** `GET /api/threads/:id/items/:itemId/files/:name?sha=` (`server/index.mjs`) answers with the whole file, read whole with `Blobs.get` and checked against its hash (`servedReviewFile`, `server/review-files.mjs`), with `nosniff`, `Content-Security-Policy: sandbox; default-src 'none'` and `Cross-Origin-Resource-Policy: same-origin`.
- **Attachments already stream.** An upload has no size limit and streams into the store (`Blobs.putStream`), held to 64 KB every 30 seconds like every request body (`BODY_PROGRESS`, `server/http-server.mjs`), refused when it would leave less than 1 GB free (`server/upload.mjs`); a stored file is served a chunk at a time (`Blobs.stream`, `server/stored-files.mjs`; [assets.md](assets.md), “Attachments”). Nothing holds an answer’s writes to a progress deadline today.
- **The page’s own policy** (`appHeaders`, `server/index.mjs`) is `default-src 'self'` with `connect-src 'self'`, so a same-origin `<video>`, and the `fetch()` that feeds a GIF to `ImageDecoder`, need no change to it.

In the live test of 10 December 2026, an 8.7 MB GIF, `clip.mp4` and `shape.svg` were each refused, and four files with one SVG among them refused the review (#2219).

## The decision at a glance

```mermaid
flowchart LR
  A[An agent’s show_block or update_block] --> C["Check each file’s first bytes: its type"]
  C -->|taken| I[The item, with each file copying]
  C -->|not taken| N["Named and skipped: its place shows why, the agent’s reply says why"]
  I --> K["The copy, in the background: the agent’s folder, or its host over the link, into the review media store"]
  K -->|whole| R["Ready: its hash, size and what its header says"]
  K -->|stalled, disk full, changed| F["Failed: its place says why, the author is told"]
  K -->|"its first 64 KiB checked again"| S["GET …/files/:name, with Range: what’s copied now, the rest as it arrives"]
  R --> S
  S --> V["Video and GIF with playback controls, SVG as an image, a long text by line"]
```

## Which files a review takes, by their bytes

A file’s type is read from its bytes, never its name or extension, as `server/image-check.mjs` does today, with no decoding and no dependency. A module beside it, `server/media-check.mjs`, reads the first 64 KiB of the file (the whole file if shorter):

| Type | Read from its bytes | Served as | Drawn as |
|---|---|---|---|
| PNG, JPEG, GIF, WebP | as today (`imageInfo`) | the image type | an image, and a GIF with playback controls (“Playback”) |
| MP4 and QuickTime | an ISO base media file: a `ftyp` box first, whose major or a compatible brand is a video one (`isom`, `iso2` to `iso6`, `mp41`, `mp42`, `avc1`, `M4V `, `qt  `) and none of the image brands (`avif`, `avis`, `heic`, `heix`, `mif1`, `msf1`) ([ISO/IEC 14496-12](https://www.iso.org/standard/83102.html)) | `video/mp4` | `<video>` |
| AVIF | an ISO base media file whose major or a compatible brand is `avif` (a still) or `avis` (a sequence), and no HEIC brand (`heic`, `heix`, `hevc`, `hevx`, `heim`, `heis`, `hevm`, `hevs`). Every `ispe` property in its `meta` box, the primary item’s and any other, is held to the pixel limits, and a still whose `meta` box isn’t whole in its first 64 KiB is refused, since its size can’t be read. A sequence’s track (`tkhd`) and its `av1C` sequence header are held to them too, and each sample’s frame size is checked as it’s copied (“The copy runs in the background”) ([AV1 Image File Format](https://aomediacodec.github.io/av1-avif/)) | `image/avif` | an image, and a sequence with playback controls, as a GIF |
| WebM | an EBML header (`1A 45 DF A3`) whose DocType is `webm` ([RFC 8794](https://www.rfc-editor.org/rfc/rfc8794), [WebM container](https://www.webmproject.org/docs/container/)) | `video/webm` | `<video>` |
| Matroska | an EBML header whose DocType is `matroska` ([Matroska](https://www.matroska.org/technical/elements.html)) | `video/x-matroska` | `<video>` |
| SVG | UTF-8 text (a BOM allowed) whose first element, after an optional XML declaration, comments, processing instructions and a DOCTYPE with no internal subset (no `[`), is `<svg` with the namespace `http://www.w3.org/2000/svg` | `image/svg+xml` | `<img>` only (“SVG”) |
| Text | valid UTF-8 with no NUL byte, checked over the whole file as it’s copied | `text/plain; charset=utf-8` | a pane of numbered lines (“A long text by its lines”) |

QuickTime is taken because a Mac’s own screen recordings are `.mov` files, and the ISO format is the same. Matroska (`.mkv`) is what many screen recorders write. Whether a browser plays the container or the codec inside (HEVC, ProRes, a Matroska file in a browser that reads only WebM) is the browser’s, and a file it can’t play shows that, with its download link (“Playback”). Anything else, a PDF, a ZIP, a HEIC or an HTML page, is not taken. An HTML file is valid UTF-8, so it is taken as text and shown as its source, never as a page. A file’s Markdown names it as an image names one today, `![Clip](clip.mp4)`, and it is drawn by its checked type. A `<video>` tag in the Markdown stays text, as today: agent content reaches the DOM only through `h()` and `renderMarkdown()`.

## One file the block can’t take is skipped, not the review

**Decision.** Each file is checked on its own. A file that fails, by its name, its type, a missing path, a path outside the agent’s folders or a pixel limit, is left out, and the review is shown with the rest. Only a call whose block itself is invalid is refused, as today.
- **The agent is told in the tool’s reply,** or, for an agent on a remote host, in the reply its host’s broker gives (below): “Shown. 1 file wasn’t taken: report.pdf: it isn’t a file a review shows (PNG, JPEG, GIF, WebP, AVIF, MP4, QuickTime, WebM, Matroska, SVG or UTF-8 text, read from its bytes).” The same words as today’s refusals, one line a file.
- **The person sees it where the file goes:** the place its Markdown names shows the alt text and why, in the review, not a notice. That is the record of what happened, and nothing asks for an answer (developing.md, “Design habits”: no unactionable alarms).
- **The item keeps the skipped file** as `{ name, ref, state: 'refused', why }`, so the place can say why after a reload, and a reviewer agent reading the block sees it too.

## The copy runs in the background

The tool call waits only for each file’s first bytes. The copy into the review media store (“Disk: what piles up, and what clears it”) runs after the call returns, so neither the author nor the person waits on a transfer (the owner’s rule of 28 November 2026, #2064).

```mermaid
sequenceDiagram
  participant A as The author agent
  participant P as Postbox
  participant H as Its host’s daemon, for a remote agent
  participant B as The review media store
  alt an agent on this computer
    A->>P: show_block or update_block with files
    P->>P: open each file in the agent’s folder, check its first 64 KiB
    P-->>A: Shown, with any file not taken named
  else an agent on a remote host
    A->>H: show_block or update_block with files, through the shim
    H->>H: the broker checks each file and its first 64 KiB, and records where it is
    H-->>A: queued, with any file not taken named
    H->>P: the call, with each taken file’s transfer id, size and type, when Postbox is connected
  end
  P->>B: the item: each taken file copying
  loop each file, in the background
    alt an agent on this computer
      P->>B: putStream from the file, reopened by its record
    else an agent on a remote host
      P->>H: file-read the transfer, from an offset
      H-->>P: file-chunk lines, 1 MiB each, at most 4 unanswered
      P->>B: putStream from the chunks
    end
    Note over P,B: the page may already play what’s copied
    B-->>P: whole: its SHA-256 and size
    P->>P: item.file: ready, with what its header says, or failed and why
  end
```

- **On a host the check is the broker’s, and the call becomes a `queue` call.** Today a `show_block` or `update_block` that carries files is an `ask` on a host (`toolRoute`, `shared/remote-protocol-constants.mjs`), since the daemon reads the files and may refuse them, and only an answer the agent waits for says why; an `ask` fails at once while Postbox isn’t connected. Now the broker runs `server/media-check.mjs` itself (the module is shared, as `folderFile`’s checks are) and names the files it skipped in its own answer, so nothing is left that only Postbox can say: `toolRoute` stops returning `ask` for block files, and the call takes its tool’s route, `queue`. The shim answers once the daemon has recorded the call, and the call reaches Postbox when it’s connected, perhaps hours later. It carries each taken file’s `{ name, path, size, type, transfer }` in place of today’s base64 (`inlineReviewFiles`, `server/remote/host/broker-files.mjs`). `toolRoute`’s comment and `tests/remote-protocol.test.mjs` change with it, and remote-hosts.md, “Postbox and the daemon”, lists the new messages. Postbox checks again on the bytes it copies (below).
- **The check records the file; the copy reopens it.** The check opens the file with the agent’s folder checks (on this computer `server/agent-files.mjs`; on a host `folderFile`’s `O_NOFOLLOW` and `openedInside`), reads its first 64 KiB, records `{ real path, device, inode, size, mtime }`, and closes it. So no file stays open while a copy waits, however many an agent names in a loop, or however long a call waits for Postbox. The copy reopens the real path with the same checks, and the file must still be the same device and inode with the same size, or the copy fails as a changed file (below). On a host the record is kept under a transfer id that only that call carries, as long as the daemon keeps the call’s record (`logRetention`), so Postbox never asks a host for a path: it asks for a transfer the host’s own broker recorded (remote-hosts.md, “Security”).
- **The type and the limits come from the bytes copied, checked before they’re written.** The copy runs the same check again, pixel limits included, on the first 64 KiB it actually reads, and checks each later chunk’s frames before it writes that chunk to its draft: a GIF’s image descriptors, and an AVIF sequence’s frame sizes. A chunk that fails isn’t written, so the route, which serves only written bytes, never serves an unchecked frame (“Playing while it copies”). An agent can rewrite the file in place after the first check, and a small GIF’s header rewritten to a huge one would pass the pixel limit; so the stored type and facts are those of the hashed bytes, and if they differ from the first check the copy fails as a changed file does (below).
- **A resend of the same file copies nothing again.** Agents resend whole calls, so a revision often names a recording it already sent. A file whose record (real path, device, inode, size and mtime) matches the record of that item’s file of the same name takes it over: one still copying keeps its copy, its `copy` id and its offset, with nothing canceled or restarted, and one `ready` keeps its hash, with no copy at all. On a host Postbox compares the records the broker sent and ends the new transfer (`file-end`). A file that changed by any of them is copied anew, and the copy in flight for the old one is canceled. So an agent that revises every few minutes still gets its 10 GB recording copied once.
- **The copy reads to the size the check recorded.** A file that grows meanwhile is read to that size; one that shrinks fails with “clip.mp4 changed while Postbox copied it. Send the revision again once it’s written.”
- **Copies queue by size, so a small file never waits behind a large one.** Each agent has two lanes: files up to 16 MiB, in the order they came, and larger ones, fewest bytes left first. Each runs 2 copies at once. A screenshot in an agent’s next review starts at once, and a 50 MB clip copies before two 10 GB recordings that came before it, even while they copy. A copy yields its slot only between chunks, and never while a page is reading it, so a waiting answer always has a running copy behind it. Fewest bytes left first can keep the largest copy waiting while an agent keeps sending smaller ones; that wait is bounded by that agent’s own sends, and no other agent’s copies are in its lanes. At most 4 files are open for an agent’s copies, here and on its host. It is a queue, not a refusal: every file copies.
- **A transfer id** is 128 random bits, bound to the daemon’s session with this Postbox (its `instance`), not to a link or a turn, so a copy resumes over a new link hours later. It is dropped when Postbox ends or cancels its copy. Anything running as the person on the host can already read the file itself (remote-hosts.md, “Security”), so the id isn’t a boundary against agents; the binding keeps one call from reading another call’s transfer.
- **Over the host link** the bytes come as `file-chunk { transfer, offset, base64 }` lines of 1 MiB decoded, pulled by Postbox with at most 4 chunks unanswered per transfer. A large file then never fills a line (16 MiB) or the link’s heap, and the stream lines and snapshots of running turns pass between chunks, which is #2086’s lesson. Postbox takes a chunk only when its `transfer` and `offset` are the ones it asked for, its base64 is strict (a multiple of 4, only the alphabet, as `hostFile` checks today, `server/remote/turns-tools.mjs`), and its decoded length is at most 1 MiB and at most what remains of the recorded size; anything else fails the copy as damaged, so a daemon can’t write past a file’s size or out of order into a stored file. A dropped link resumes from the last offset Postbox stored. The daemon opens the file for a transfer while it is read and closes it after 60 seconds with no read, reopening it by its record, so a call waiting for Postbox holds no file, and a daemon that restarts still has its records and serves the transfer from where Postbox asks.
- **A copy that stalls is cut off by its progress, never by its total time:** it must move 64 KB every 30 seconds, as every request body does (`BODY_PROGRESS`). A 10 GB video over a slow link takes as long as it takes. A copy waiting for Postbox to connect, or in its lane’s queue, isn’t stalled: the deadline runs only while it copies.
- **Disk:** the copy is refused, and its draft removed, if it would leave less than 1 GB free, as an upload is (`server/upload.mjs`).
- **A copy’s states are stored as `item.file` events, one as it starts and one as it ends,** public, carrying metadata only, with its conversation’s `threadId`, so `publicFrame` sends it only to pages with that conversation open (#1155) and, hosted, only to the room’s members, as every `item.file` event: `copying` when it leaves its lane’s queue, then `ready` with its SHA-256, size and header facts (below), or `failed` with why. The item’s file record before it is `{ name, ref, copy, size, type, state: 'queued' }`, with the size the check recorded and `copy`, 128 random bits made at the call, which names this copy to the route (“Playing while it copies”) and stays on the record once it’s ready. A copy’s byte progress isn’t stored or streamed: a video, a GIF or an AVIF sequence plays from what’s copied, with “Copying, 1.4 GB” beside it, and any other file’s place, a still AVIF included, shows “Copying clip.svg” until it is ready.
- **A failed copy tells the author,** in the words above, as an entry of a new source, **Copy failed**, made by `item.file`’s `failed`, whose item is the block (rooms-at-scale.md, “What an entry is”), and it wakes the author, since only the author can send the file again and it may be idle, waiting on its reviewers (decided 11 December 2026). A copy refused for the disk wakes the author too, as the owner ruled on 11 December 2026, and says why: “Postbox’s disk is nearly full, so clip.mp4 wasn’t kept. Send it again once the person has freed space.” The person’s disk “needs you” says the same. The person sees the same words at the file’s place, and nothing asks them for anything.
- **A revision that replaces a file still copying with another file cancels its copy** and removes its draft; it was never whole, so it isn’t kept in `pastFiles`. A conversation or item deleted mid-copy cancels it too. The cancel drops the copy’s `mediaCopies` entry in the same commit, so a restart never starts it again.
- **A restart starts every unfinished copy again from its start,** queued ones included, so the author spends no turn on it (#1975). It finds them in a private state key, `mediaCopies`, of `{ threadId, itemId, name, copy }` plus the file’s record, for every file an item’s current revision names: `failed` drops its entry, `ready` marks it ready and keeps the record a resend is matched against (“The copy runs in the background”), and a revision that stops naming the file, or the item’s delete, drops it; so a restart starts only the entries not ready, reads that list and never scans the conversations. Only `server/review-media-copies.mjs` reads it, as only `server/app-notes.mjs` reads `appNotes`, and `tests/published-kept-out.test.mjs` finds none of it in any answer a page or a host gets (security-boundaries.md, “What reaches the browser”). A local copy reopens its file by its record; a host copy asks its transfer from offset 0. It fails only when the file is gone, is another file or another size, or the host no longer has the transfer: “clip.mp4 changed, or is gone, since Postbox checked it. Send the revision again.” The bytes it copies are checked again as on its first run.
- **How its blobs are held.** The copy writes a draft and places it under its hash only once it is whole (`putStream`), and the line index the same way. The item’s file record names both only in `item.file`’s `ready`, in the same commit, so a blob is never named before it is whole and never left unnamed after: a copy canceled or failed removes its draft, and a blob already placed that no record came to name is removed as a refused staged put is today (`Blobs.settle`). A copy whose draft lands on a blob already there keeps that blob (`place`, `server/blobs.mjs`), and it counts as `writing` from then until its `ready` commits, so a removal of that hash in the meantime skips it (“Disk: what piles up, and what clears it”). Once named, the blobs are held by the records that name them, and removed when none does (“Disk: what piles up, and what clears it”).
- **What a header says** is read as the copy passes, with no decoding: an image’s width and height (as today); a video’s width, height and duration, and its frame rate when it is constant (an MP4’s video track: `tkhd`, `mdhd` and one `stts` entry; a WebM’s or a Matroska file’s `PixelWidth`, `PixelHeight`, `Duration` and `DefaultDuration`); a GIF’s frame count and total duration (each frame’s delay is the page’s, from `ImageDecoder`, so a GIF of millions of frames stores two numbers), and every frame’s image descriptor is checked to lie inside the GIF’s screen, which is what holds each frame to the pixel limits, or the copy fails as damaged; a text’s line count. An MP4 whose `moov` box comes after its media is read the same way, since the copy passes the whole file. The reader skips boxes and elements by their sizes and never buffers one whole: it keeps at most 1 MiB of `moov`, `tkhd`, `mdhd` and `stts`, and an EBML element of unknown size, common in recorded WebM, leaves its facts out. A size that runs past the file’s end fails the copy as a damaged file; it is never an allocation. A fact the header doesn’t give is left out, and the file still plays.

## The route: ranges, and who may read it

**Decision.** The route stays `GET /api/threads/:id/items/:itemId/files/:name?sha=<sha256>`, found the same way (`findReviewFile`: a file on the item’s current revision or its `pastFiles`, every miss the same 404). It also takes `?copy=<id>` in place of `sha`, which finds a file by its record’s `copy`, while it copies and after (“Playing while it copies”). It serves a file streamed from the store, never read whole. A review’s files stored before this change are still found, in the blob store they were put in.

- **Ranges** ([RFC 9110, “Range requests”](https://www.rfc-editor.org/rfc/rfc9110#name-range-requests)): `Accept-Ranges: bytes`, a strong `ETag` that is the file’s SHA-256, `Content-Length` always. One range gets `206 Partial Content` with `Content-Range`; a range past the end gets `416` with `Content-Range: bytes */<size>`; an `If-Range` that doesn’t match the ETag gets the whole file. A request for several ranges gets the whole file as `200`, which the RFC allows: a media element asks for one range at a time, and a multipart answer is code nothing needs.
- **The hash on a range.** A whole read is still checked against its hash as it goes (`Blobs.stream`). A range can’t be, since the hash covers the whole file: a range is checked against the recorded size only, and its bytes are read from the blob, which was hashed as it was written, by a new method beside `stream` and `get`, `Blobs.range(sha256, size, start, end)`, which owns that rule. A blob damaged on disk later plays a damaged frame; it can’t serve another file’s bytes, since the route finds the blob by the hash the item records.
- **A slow reader is cut off by its progress too,** by new code beside `BODY_PROGRESS` in `server/http-server.mjs`, which today holds only request bodies. The answer’s writes must drain 64 KB every 30 seconds, or the connection is closed, which frees its file. A paused `<video>` stops reading once it has buffered enough, so this ends its connection, and the browser asks again with a `Range` when it plays on. There is no limit on a whole answer’s time.
- **Headers by type:**

| | Content-Type | Content-Disposition | Content-Security-Policy |
|---|---|---|---|
| Image (AVIF included), video | the checked type | `inline` | `sandbox; default-src 'none'` |
| SVG | `image/svg+xml` | `attachment` | `sandbox; default-src 'none'` |
| Text | `text/plain; charset=utf-8` | `inline` | `sandbox; default-src 'none'` |

  Every type also gets `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: same-origin` (`SAME_ORIGIN_ONLY`, so another site can’t embed it to learn its size or timing). A `?sha=` answer gets `Cache-Control: private, max-age=31536000, immutable`, since its URL names the hash; a `?copy=` answer gets `no-store` and no `ETag`, since its bytes aren’t whole or hashed when it starts.
- **A text’s lines** come from the same route with `&lines=<from>-<to>`, as JSON (`{ from, lines: [string] }`, `application/json`, with the route’s `nosniff`, sandbox policy, `Cross-Origin-Resource-Policy` and immutable cache, since the URL names the hash), up to 2,000 lines and 1 MiB an answer, a line longer than 64 KiB cut there with its length said, so a 2 GB file with no newline is one short answer: the copy writes a line index beside the file, as a blob of its own holding the byte offset of every 1,024th line, and of any line that starts more than 1 MiB past the entry before it, named on the file’s record. So line 9,000,000 of a 2 GB log is one index read and one seek, and no read scans more than 1 MiB to its line, however long the file or its lines.
- **Range parsing:** the numbers are safe integers, a suffix range (`bytes=-N`) is the last N bytes, and `bytes=-0` gets `416`. Every check of who may read and which file it is runs first, so a reader who may not read it gets the same 404 for a GET or a range, never a `416` that says the file’s size.
- **Who may read it, here:** the page, as today. Postbox answers only requests addressed to `127.0.0.1` or `localhost` on its port, and refuses another site’s `Origin` (security-boundaries.md, “This computer alone”). A read needs no token today; when reads need the page’s token (#1610, security-boundaries.md, “Reads, planned”), this route needs it too, and costs the page nothing: `<video>`, `<img>` and `fetch()` from the page are same-origin, so the browser sends the `SameSite=Strict` cookie with each. A sandboxed app frame never loads this route: it has an opaque origin and loads only `/media/` (sandbox.md).
- **Who may read it, hosted:** a signed-in person who is a member of the item’s room, as every route that carries a room’s data (hosted.md, “Who may reach a room”); to anyone else it is the same 404. Range requests pass through the load balancer unchanged, and a paused video’s connection idle past its timeout is closed and asked again, as above.

## SVG

**Decision.** An SVG is drawn only as an `<img>`, from the route, in Preview and in Lines. It is never inlined into the page, never put in a frame, never rasterized by Postbox, and never served as a page.

- **Why it runs no script and loads nothing.** A browser draws an SVG referenced by `<img>` in the secure animated mode: no script runs, no external resource loads, and its links don’t navigate ([SVG Integration, “Referencing modes”](https://www.w3.org/TR/svg-integration/#secure-animated-mode)). That holds whatever the SVG holds: `<script>`, event attributes, `<foreignObject>` with HTML, `<use href>` or `<image href>` pointing out, or a stylesheet `@import`.
- **Why the headers too.** The same URL opened on its own, in a new tab or by an agent’s link in the draft, would render the SVG as a document on Postbox’s origin, where its script would run with the page’s cookie and API. `Content-Disposition: attachment` makes a navigation download it instead, and `Content-Security-Policy: sandbox; default-src 'none'` gives it an opaque origin with no script even where a browser renders an attachment. Either alone closes it; both are kept, since each is one header and a browser has ignored each in some version. `nosniff` keeps the type as sent.
- **Why not the alternatives.** Inlining the SVG’s markup into the page runs its event attributes as Postbox. A sandboxed frame needs the `sandbox` header page Postbox already has for apps, which would let the SVG’s script run in it and talk to the bridge, for nothing a review needs. Rasterizing on the server needs a renderer Postbox doesn’t have, a native dependency, for no function the browser lacks.
- **Its size for a region** is what the browser reports for the drawn image (`naturalWidth`, `naturalHeight`), and a region is in those CSS px (“Comments on a frame, a point or a box, and a line”).
- **A downloaded SVG** opened later from the disk runs as a file of the person’s, outside Postbox’s origin, as any download does. That is accepted.
- **What it costs.** An SVG that is slow to draw costs the person’s tab, as a heavy page does; no size limit is added for it.

This is reviewed as a security change. AGENTS.md, “Security boundaries”, needs no new rule: agent content stays data, drawn by the browser’s image path, and the route serves it as a download with a sandbox policy.

## Playback

**Video.** A `<video>` with the browser’s own `controls` (play, pause, seek, volume, full screen), `preload="metadata"` once its file is ready and `preload="none"` while it copies, and no `autoplay` or `loop`, so nothing plays until the person plays it. Postbox adds three controls beside it: back one frame, forward one frame, and “Comment on this frame”, with the keys `,` and `.` for the frame steps while the video has focus. A step pauses the video and seeks by one frame’s duration when the header gave a constant frame rate, or by 1/30 s when it didn’t, and the readout says which: “Frame 312 · 0:10.400” or “0:10.400”. The time shown is the presented frame’s own, from `requestVideoFrameCallback`’s `mediaTime` ([Video frame callbacks](https://wicg.github.io/video-rvfc/)) where the browser has it, else `currentTime`. A video the browser can’t play shows that, with the file’s download link, from the element’s `error`.

**GIF.** A GIF over one frame is drawn into a `<canvas>` by `ImageDecoder` ([WebCodecs, “ImageDecoder”](https://www.w3.org/TR/webcodecs/#imagedecoder-interface)) fed from the route, one range after another, each asked for when the one before has ended, so it starts on its first frame before the rest has arrived. It has play and pause, a slider over its frames, and the same frame steps and keys; it doesn’t play until the person plays it. Its frame number is exact, since a GIF’s frames are numbered, and its time is the sum of the delays before that frame. A browser without `ImageDecoder` (feature-detected, never by name) draws the GIF as an `<img>`, playing as browsers play GIFs, with no frame controls; there a comment marks the image as a still one.

**AVIF.** A still AVIF is an image. A sequence (`avis`) plays as a GIF does, through `ImageDecoder`, and as a plain image where the browser lacks it.

**Starting before it has loaded.** All of them play while the rest still arrives: the video by the browser’s own range requests, the GIF and AVIF sequence by the decoder reading the stream. That holds while the file is still being copied too (“Playing while it copies”).

## Playing while it copies

**Decision** (the owner, 11 December 2026). A video, a GIF or an AVIF plays from the part already copied, so a recording over a slow host link starts within seconds, not when its copy ends.

```mermaid
sequenceDiagram
  participant V as The page’s video
  participant R as The route
  participant C as The copy
  participant D as Its draft
  C->>D: bytes, in order, from the agent’s folder or its host
  C-->>V: item.file copying: its first 64 KiB checked again, so the person may play it
  V->>R: on play, GET ?copy=id, Range bytes=0-
  R-->>V: 206, Content-Range bytes 0-c/size: what’s copied now, from the draft
  V->>R: Range from c+1
  R->>C: wait for the copy to reach it
  C-->>R: reached
  R-->>V: what’s copied from there, from the draft
  C->>D: whole: hashed, placed under its hash
  Note over V,R: an answer already open keeps reading its file, and later ones read the placed file
```

- **How the route serves a draft.** The copy keeps, in memory, its draft’s path and how many bytes it has written, under its `copy` id. The route finds a file by `?copy=` on the item’s record; while the record says `copying`, it reads from that draft, and once `ready`, from the placed file. A draft is never named by a path in a request, and a copy that isn’t running has no draft to read.
- **Nothing is served before the type is checked again.** A file is playable only once its `item.file` says `copying`, which the copy records after it has checked its first 64 KiB against the first check (“The copy runs in the background”), so the browser never gets bytes whose type or pixel size differs from what the item says.
- **The size is known from the start,** since the copy reads to the size the check recorded. So every answer gives `Content-Range: bytes a-b/<size>` and `Content-Length` as for a whole file, and the browser seeks and lays out a scrub bar as for a whole file.
- **How the page learns the copied length grows: it doesn’t need to.** An answer ends at what’s copied when it starts: its `Content-Range` is `bytes a-c/<size>`, where `c` is the last byte written, at most the range asked for, which RFC 9110 lets a `206` carry and a media element then asks past. So an answer holds its connection only as long as it takes to send bytes already on disk. A request that starts past what’s copied waits for the copy to reach it, the copy waking it as it writes, with no polling on either side, and is held to the copy’s progress deadline, so a stalled copy ends it.
- **A copying file never holds the person’s connections.** Postbox speaks HTTP/1.1, where a browser opens six connections to a host and each tab’s event stream holds one (`app/js/client.mjs`; [running.md](../running.md)). So the page bounds what copying files may hold: a copying file loads nothing until the person plays it (`preload="none"`, and a GIF’s or AVIF’s first range only on play), a file still queued can’t be played yet and says “Waiting to copy”, and at most one copying file loads at a time on a page: playing another pauses the first and aborts its requests. So at most one connection waits on a copy, and the person’s comments and the page’s reads always have four, less one for each other Postbox tab open in that browser.
- **The copy stays in order.** A reader waiting far ahead doesn’t reorder it, so a file whose index sits at its end (an MP4 or QuickTime file whose `moov` comes last, as many screen recorders write it) plays only once the copy reaches its end. A file written for streaming, with its index first, plays from its first seconds. An AVIF sequence whose `moov` isn’t in its first 64 KiB isn’t playable until it’s ready.
- **The hash on a partial file.** Bytes served from a draft are checked against no hash, since none exists until the file is whole. They are exactly the bytes the copy read, in the draft it writes, and the hash, when the file becomes final, is of those bytes. If the copy fails, `item.file`’s `failed` reaches the page, which stops the element and shows why at its place, and the route closes every answer open on that draft.
- **When the file becomes final.** Once the copy has read the whole file, the draft is synced and renamed under its hash, and `item.file` records `ready` in one commit (“How its blobs are held”). An answer already reading the draft keeps its open file, which the rename doesn’t move. Answers after it read the placed file; a `?copy=` URL keeps working, so a playing video isn’t restarted, and the page uses `?sha=` for any file it first draws once ready.
- **Text isn’t served while it copies.** Its pane needs its line index, which is whole only when the copy is, so a text file shows “Copying build.log, 1.4 GB” until it is ready.
- **Who may read a draft** is who may read the file: the same checks run first, and the same 404 answers a reader who may not.

## Comments on a frame, a point or a box, and a line

**Decision.** A comment on a file stays on the line of the draft that names it, as every comment on a figure does today, and adds `media`, which says which file, and where in it:

```js
media: {
  name: string,     // the file, as the review names it
  sha256?: string,  // the file it was made on
  copy?: string,    // or, made while the file still copied, its copy, until the review fills in sha256
  t?: int,          // a video’s or GIF’s frame: its time in ms from the start
  frame?: int,      // its frame number from 0: always for a GIF, for a video with a constant frame rate
  line?: int,       // a text’s line, 1-based
  region?: { x, y, w, h, width, height },  // a point (w and h 0) or a box, in the file’s own pixels
}
```

- **A region is in the file’s own pixels:** an image’s, a video frame’s or a GIF’s width and height from its header, which `width` and `height` must equal, so an agent can crop its own file with it directly. An SVG’s are the CSS px the browser drew it at. Each is an integer up to 16,384 (`MEDIA_REGION_PX`, a new constant in `shared/limits.mjs`), and the region stays inside: `x + w ≤ width`, `y + h ≤ height`. The bound keeps a comment’s numbers sane for the schema and the agent; it limits no file, since an image is already at most 8,192 px a side (`reviewImageSide`) and a video’s frame is the browser’s to decode. The shape is the region of an app’s review (`REGION`, `shared/review-regions.mjs`, whose own bound is `REGION_PX`), with its `version` replaced by the file’s `sha256`, and its `under` left out, since a file has no parts to name. A diagram’s region (#2220) is #2220’s, in its drawing’s units, and isn’t a file.
- **Marking it** works as on an app (#856): a click marks a point and a drag a box, on Postbox’s own layer over the image, the paused frame or the GIF’s canvas, and the arrow keys move and size it from the keyboard. Marking on a video pauses it.
- **How an agent reads it** (`commentAt`, `shared/review-comments.mjs`): “clip.mp4, frame 312 at 0:10.400, box at 640, 360, 200 × 120 px”, or “build.log, line 9,001”. `review_block` takes the same `media`, so an agent can point at a frame or a line too, and it’s checked by the same schema: `review_block` today refuses a region on a Markdown review, and stops doing so for `media`.
- **A comment made while its file copies** names the copy (`media.copy`) in place of `sha256`: “Comment on this frame” works as soon as the frame plays. At `item.file`’s `ready` the review’s queue fills in the hash and drops `copy`; at `failed` the thread is outdated.
- **It follows and goes outdated by its file, decided when the file is.** The comment follows its draft line by the rules for a line comment (review-experience.md, “Threads: states, collapse and the comment log”). Agents resend whole calls, so a revision that names `clip.mp4` again, changed by its record, starts a copy whose hash isn’t known yet. Until its `item.file`, a thread on it stays open on the hash it was made on, which `pastFiles` still serves. At `ready` it becomes outdated only if the new hash differs: identical bytes keep every frame comment. At `failed`, or when the revision names no file of that name, it becomes outdated. A new recording is a new file, and its frame 312 is another picture.
- **An `item.file` isn’t a revision.** The revision is the `update_block` that named the file, counted once. When a `ready` outdates a reviewer’s thread on the file, it makes a Re-review entry for that reviewer (review-experience.md, “Re-review”), unless one from that revision still waits for it, so a reviewer re-reads a changed recording once, and an unchanged one not at all.
- **Where it sits in the thread store.** `media` is part of a thread’s place, among its index Head’s fixed fields, as `line` and `region` are (#2229, `designs/architecture/review-threads.md`, “The records”), and an `item.file` that outdates threads is a change the review’s queue sequences, as its other changes are.
- **Opening it** seeks the video or GIF to its frame and pauses there, at the frame’s midpoint when the rate is known (so a time in whole milliseconds never lands on the frame before), scrolls a text to its line, and draws its region.

## A long text by its lines

A text file named in the draft is drawn as a pane 20 lines tall that scrolls through the whole file, its lines drawn as text through `h()`, never as Markdown, and numbered as Lines numbers the draft, and it draws only the lines in view, each page fetched with `&lines=`. A click on a line number comments on that line (`media.line`). A text file is `ready` only once its index is placed, so the pane never asks for lines it can’t find. A text file has no limit of its own: a build log of millions of lines scrolls and is commented on as a short one is.

## Disk: what piles up, and what clears it

Decided with the owner’s answer of 11 December 2026 (“Decided”, its second answer). Without size caps, a review’s files are what grows fastest: a 2 GB recording revised ten times would hold 18 GB in its 8 past files, and today nothing removes a review’s file once stored (`server/blobs.mjs` has no release, and `pastFiles` only drops names).

```mermaid
flowchart LR
  F["A revision’s files, and its past files"] -->|named by| C[("reviewMedia: each file’s hash, how many records name it, its size")]
  C -->|"a count reaches 0"| X[Removed after the commit, with its line index]
  C --> T["Bytes held, in all and by room"]
  T --> L{"Free space under the disk line?"}
  L -->|yes| N["One “needs you”: what holds the disk, largest rooms first"]
  L -->|"back above the line"| G[It goes, with nothing to dismiss]
```

**A review’s files that nothing keeps are removed.**
- **A store of their own.** A review’s files are kept in `<data>/review-media/`, content-addressed as the blob store is, apart from attachments, so a count of what names them is the whole truth for that folder. Files stored before this change stay in the blob store, and nothing removes them yet (#2230).
- **Counted by what names them.** A private state key, `reviewMedia`, holds for each hash how many file records (an item’s `files` and `pastFiles`) name it, its size, and the bytes each room holds, kept by the reducer as `assetRooms` is for assets ([assets.md](assets.md), “Assets”). It is private because no page needs it and, hosted, it would tell every member about every room; the server builds the “needs you” text from it, and it is held as `mediaCopies` is. Each event changes it by what it adds and drops, so it costs the same however many files Postbox holds.
- **What drops a name:** a revision that pushes a file out of `pastFiles`, an item deleted, a conversation erased. Comments don’t hold a file: an outdated comment keeps its `media` anchor, and its excerpt is the draft’s text, not the file.
- **Past files are kept within a budget.** `pastFiles` keeps the newest 8 replaced files, as today, and of those only the newest whose sizes add up to 1 GiB, the newest always kept. A page still on an older revision whose file was removed shows “This file was in an earlier revision and has been removed” at its place.
- **Removal.** When a count reaches 0, the event that drops it lists the hash in `reviewMediaReleases`, private as well, and Postbox removes the file and its line index right after the commit, under the store’s `dropping` guard. At the unlink it reads the count again, and skips a hash a copy has placed but not yet committed (the store’s `writing` set, which `settle` already honors), so a copy that just reused those bytes keeps them. A release a crash left is removed at the next load, before any write, as `server/asset-orphans.mjs` does for assets. A file in the folder that nothing names and nothing released is kept and counted in the log, never deleted, as for assets (#691).

**The person sees the disk filling before it’s full.**
- **Measured, not walked.** Postbox reads the data folder’s free space (`statfs`) when a copy or an upload starts, at load, and every 10 minutes while it runs. The bytes it holds come from running totals the reducer keeps: review media in `reviewMedia`, attachments in a new total beside `files` kept as `assetRooms.bytes` is (`shared/state-assets.mjs`), assets in `assetRooms`. None of it walks a folder or sums a list. Two modules read `reviewMedia`: `server/review-media-store.mjs`, which removes released files, and `server/disk-line.mjs`, which measures the line.
- **One “needs you”** when free space falls under the disk line, 10 GB or 10% of the disk, whichever is smaller: “Postbox’s disk has 8.2 GB free. Review files hold 41 GB, attachments 3 GB, assets 1 GB.” It lists the five rooms holding the most, each a link, and says that deleting a room removes its review files. When Postbox holds little of what’s used, it says so instead of pointing at rooms: “Postbox’s files hold 2 GB; the rest is other files on this disk.”
- **How it’s kept and shown.** It is Postbox’s own need, not an agent’s: a public state key, `disk`, holds `{ low, free, line, at }` and the totals above, set by one event, `disk.line`, committed only when free space crosses the line or its 2 GB margin, never on every reading. So it survives a restart, and the load’s reading clears or raises it. The “needs you” list reads it beside the agents’ needs (`needsYou`, `app/js/client.mjs`, which today reads agents’ sessions through `needsYouNow`, `shared/needs.mjs`, gains it as a source), shown first, with no agent and no room. Only the person can choose what to delete, so it is theirs, and it raises no notification, sound or focus move: it waits in “needs you” as every need does. It has no button to dismiss it. It goes on its own once free space is 2 GB above the line, so it doesn’t come and go around it, and it isn’t raised again until it has gone.
- **At the floor,** 1 GB, copies and uploads are refused with their words, as uploads are today, and the “needs you” already says why.
- **Hosted,** the disk is the operator’s, not a member’s: `disk.line` isn’t committed, and the line is logged (#2230).

**What else piles up is #2230.** Agents’ worktrees under `<data>/worktrees/` (`server/adapters/agent-worktree.mjs`) are kept across turns and restarts and removed by nothing, and attachments have no release. Removing a worktree can lose an agent’s uncommitted or unpushed work, which needs a rule of its own, and the disk line counts worktrees only once their sizes are kept without walking them. #2230 decides both; this design counts only what it can count in constant time.

## The limits that remain, and what each protects

| Limit | Value | What it protects |
|---|---|---|
| Files a revision names | 8 (`LIMITS.appFiles`) | The review’s page and the item’s record stay small: each file is a place on the page and a record in every snapshot |
| A name | letters, digits and `- _ .`, up to 64 (`FILE_NAME`) | The name goes in a URL path and a `Content-Disposition` header unescaped |
| An image’s or a GIF frame’s pixels | 8,192 px a side, 32 megapixels (`reviewImageSide`, `reviewImagePixels`) | The person’s tab: a small file can decode to a bitmap of gigabytes. A GIF’s size is its screen grown to its first frame, as a browser draws it, and later frames are drawn inside that |
| Free disk | 1 GB kept free | The person’s disk, and the event log’s next write, as for uploads (#870) |
| The disk line | 10 GB or 10% of the disk free, whichever is smaller | The person learning that the disk is filling while they can still choose what to delete (“Disk: what piles up, and what clears it”) |
| Past files’ bytes | 1 GiB a review, the newest past file always kept | The disk: a large recording revised many times keeps its older versions only up to this |
| A copy’s and an answer’s progress | 64 KB every 30 seconds | A stalled transfer holding a file, a draft and a connection forever; never a total time (#2064, #2022) |
| A host transfer’s open file | closed 60 s after its last read, reopened by its record | Open files on the host while a copy waits or after Postbox has gone |
| Chunks in flight on the host link | 4 of 1 MiB per transfer | The link’s lines and heap, which carry running turns (#2086) |
| A text answer | 2,000 lines and 1 MiB, a line cut at 64 KiB | One answer’s size and the pane’s memory; the pane asks for what it draws |
| Copies at once | 2 per agent for files up to 16 MiB, in order, and 2 for larger ones, fewest bytes left first | Open files on the host and here, without a small file waiting behind a large one |
| A comment’s region | 16,384 px a side (`MEDIA_REGION_PX`) | The comment schema’s numbers; no file is limited by it |
| Past files an item keeps | 8 (`reviewPastFiles`) | The item’s record, so a page still on an older revision can load its files |
| Waiting answers | each held to the copy’s progress, and ending at what’s copied | A request for bytes a stalled copy will never write |
| Copying files loading on a page | one at a time, and none until played | The page’s six HTTP/1.1 connections, so the person’s own requests never queue behind a copy (#2064) |

**Removed:** 5 MiB a file (`reviewImageBytes`) and 20 MiB a revision (`reviewImagesBytes`), which held a file whole in memory, and the remote host’s 12 MB in one line. Each existed because the file was read whole; nothing is now. Show_block’s description changes in the same pull request.

**Not added:** no limit on a video’s length, size or resolution, a GIF’s frame count, an SVG’s size or a text’s length. Each costs the person’s disk, which the disk line shows and the 1 GB floor bounds, or their tab. A video and a text reach the tab a range or a page at a time. A GIF or an AVIF sequence doesn’t: `ImageDecoder` keeps the whole encoded file it is fed, as `<img>` does, so a 2 GB GIF costs about 2 GB in the tab. That is accepted, function first: an animation that large is rare, the tab is the person’s to close, and a bound would refuse the recording the review exists to show.

## What it rests on

- **Function first** (intent.md): the live test’s three refusals had no risk named for video or a large GIF, and the one risk named for SVG, script, is closed by drawing it as an image.
- **The browser streams media itself** given ranges: `<video>` asks for the ranges it needs, and seeks without the whole file. So streaming is a property of the route and the store, and the page adds no player.
- **The blob store already streams:** `putStream` and `stream` (#870) carry any size at a chunk of memory. The copy and the route reuse them.
- **A host is never asked for a path.** Nothing on a host can reach back to the laptop, and the laptop asks a host only for what its broker recorded for an agent’s call (remote-hosts.md, “Security”).

## Tests that hold it

Each fails on the code before its change:
- **The check, by bytes** (`tests/media-check.test.mjs`): each type taken from a fixture with a misleading extension; HEIC refused though it is an ISO file, and AVIF taken with its `ispe` size held to the pixel limits; a Matroska file taken and an EBML DocType other than `webm` or `matroska` refused; an SVG with a DOCTYPE internal subset refused; text with a NUL, or invalid UTF-8 past its first 64 KiB, failed at the copy.
- **Outdating by file** (`tests/review-media-copy.test.mjs`): a revision that resends identical bytes keeps every frame comment open; one that sends a new recording outdates them at `ready`, not before, and makes one Re-review entry for each reviewer it outdated; an `item.file` doesn’t count as a revision.
- **One file skipped** (`tests/review-files.test.mjs`): a review with an SVG, an MP4 and a PDF is shown with two files, the PDF’s record says why, and the reply names it.
- **The copy** (`tests/review-media-copy.test.mjs`): a GIF whose header is rewritten after the check to a size past the pixel limit fails its copy; the call returns before a 64 MiB file’s copy ends; a file truncated mid-copy fails with its words; a revision mid-copy cancels it and leaves no draft; a restart starts every unfinished copy again, queued ones included, and fails only one whose file is gone or changed; a file swapped for another of the same size between the check and the copy fails by its inode; a 16 KB file named after two 10 GB ones starts at once, and a 50 MB one copies before them; an update mid-copy that names the same file finishes one copy, not two, and one naming a `ready` file copies nothing; a restart doesn’t copy a `ready` file again, and a resend after the restart still copies nothing; a canceled copy isn’t started again after a restart; 100 calls of 8 files each leave at most 4 files open; a copy short of the free floor is refused and removed; the author’s failure entry wakes it.
- **The host link** (`tests/remote-turns-review-files.test.mjs`, extended): a 40 MiB file crosses in chunks, never more than 4 unanswered, with a turn’s stream lines arriving between them; a dropped link resumes at its offset; a transfer id from another session reads nothing; the broker names a skipped file in its queued answer, and `toolRoute` gives `queue` for a call with files; a call queued while Postbox is away for an hour still copies when it connects, with no file open on the host meanwhile; a daemon restart resumes its transfers; a chunk at the wrong offset, past the recorded size, over 1 MiB or with loose base64 fails the copy.
- **The route** (`tests/review-files-route.test.mjs`, extended): `206` with its `Content-Range`, `416` past the end, `If-Range` mismatched gives `200`, several ranges give `200`, a non-member’s range a 404, the headers of each type above, and `&lines=` at the end of a 5-million-line file in the same time as at its start. A response read slower than 64 KB in 30 s is closed.
- **Playing while it copies** (`tests/review-media-copy.test.mjs` and `tests/browser/review-media-video.spec.mjs`): with the copy slowed to a fixed rate, the video is `playing` before the copy is whole; an answer ends at what’s copied; a range past what’s copied waits and is answered as the copy reaches it; a file isn’t playable before its first 64 KiB is checked again; a review with eight copying videos and GIFs, one of them playing, still sends a comment at once; playing a second pauses the first; a GIF whose fifth frame’s descriptor goes past its screen, played while it copies, gets no bytes past its fourth frame, and its copy fails; a GIF image descriptor split across a chunk boundary is still checked before its image data is written; a frame comment made while the file copies gets its hash at `ready`; a stalled copy closes its waiting answers; a failed copy stops the video and shows why; the copy’s end doesn’t restart a playing video; text isn’t served while it copies.
- **Disk** (`tests/review-media-disk.test.mjs`): a file pushed out of `pastFiles`, an item deleted and a room erased each remove the file once nothing names it, and not before; two reviews naming the same bytes keep them until both drop them; the 1 GiB past-file budget; a release left by a crash is removed at load; a removal skips a hash a copy has just placed; a file nobody names nor released is kept; the “needs you” appears under the line, lists rooms by bytes, says so when Postbox holds little of the disk, survives a restart, and goes 2 GB above it, with no notification; a copy refused for the disk wakes the author like any other failure; and the counts cost the same with 10 and 100,000 files.
- **SVG** (`tests/browser/review-media-svg.spec.mjs`): an SVG holding `<script>`, an `onload` attribute and an `<image href>` to a test server draws in Preview and Lines; the script doesn’t run (a global it would set stays unset), the test server gets no request, and navigating to its URL downloads it rather than rendering it.
- **The video** (`tests/browser/review-media-video.spec.mjs`): a WebM larger than the old 20 MiB, made at test time from a small committed WebM padded with an EBML `Void` element past its media, so nothing large is committed. Playwright’s Chromium plays WebM, not MP4’s H.264 ([Playwright, “Browsers”](https://playwright.dev/docs/browsers)), so MP4 is checked by bytes and by the route only. It asserts that the video is `playing` while the bytes the route has sent are less than the file’s size, then pauses it past the answer’s progress deadline and plays on, still playing (the spec starts its server with a deadline of 2 seconds, through `httpServer`’s `progress` option, `server/http-server.mjs`, so the pause costs seconds, not 35); then pauses it, steps forward three frames, marks a box, and sends a comment; the agent receives `media` with that frame’s number, its time and the box in the video’s pixels; reopening the thread seeks to that frame and draws the box.
- **The GIF** (same spec): a GIF of 60 frames plays, pauses, steps, and gets a comment whose frame is exact.
- **Both browser runs,** at the normal speed and with `POSTBOX_STREAM_LAG=300`, as for every visible change (AGENTS.md, “The gate”).

## Revisit when

- **A review needs a type this doesn’t take,** such as a PDF: a type is added to the table with its check by bytes and how it is drawn, and a type that can run anything is drawn the way SVG is.
- **A browser the person uses lacks `ImageDecoder` and they need to step a GIF there:** then a GIF decoder in the page, which is code to own (the owner kept the plain image on 11 December 2026).
- **A recording whose index is at its end** needs to play before its copy ends: then the copy reads that index first, out of order.
- **#2230 decides worktrees and attachments:** the disk line then counts them too.
- **Reads need the page’s token** (#1610): this route is one of them, and its spec adds the tokenless read’s refusal.
