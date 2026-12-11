# A review’s media: GIF, video, SVG and large files, streamed

Part of [the architecture](../architecture.md). How a review block takes, stores, serves and plays the files an agent names for it, and how a comment points at a frame, a point or box of a figure, or a line of a long file. It is the architecture decision that [review-experience.md](../review-experience.md), “Media”, asks for before stage 5’s code lands: #2219 (media) and #2220 (regions on a figure). The boundaries it changes are summarized in [security-boundaries.md](security-boundaries.md), “A review’s media”.

**Status.** Proposed, 11 December 2026. Nothing here is built. The owner decided what it serves on 10 December 2026: “Support data streaming to support very large videos and objects. Allow playback controls and comments on frame and line. GIF, Video, and SVG are supported.” (review-experience.md, “Decisions”, records it as its fourth.)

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
  I --> K["The copy, in the background: the agent’s folder, or its host over the link, into the blob store"]
  K -->|whole| R["Ready: its hash, size and what its header says"]
  K -->|stalled, disk full, changed| F["Failed: its place says why, the author is told"]
  R --> S["GET …/files/:name, with Range"]
  S --> V["Video and GIF with playback controls, SVG as an image, a long text by line"]
```

## Which files a review takes, by their bytes

A file’s type is read from its bytes, never its name or extension, as `server/image-check.mjs` does today, with no decoding and no dependency. A module beside it, `server/media-check.mjs`, reads the first 64 KiB of the file (the whole file if shorter):

| Type | Read from its bytes | Served as | Drawn as |
|---|---|---|---|
| PNG, JPEG, GIF, WebP | as today (`imageInfo`) | the image type | an image, and a GIF with playback controls (“Playback”) |
| MP4 and QuickTime | an ISO base media file: a `ftyp` box first, whose major or a compatible brand is a video one (`isom`, `iso2` to `iso6`, `mp41`, `mp42`, `avc1`, `M4V `, `qt  `) and none of the still-image brands (`avif`, `avis`, `heic`, `heix`, `mif1`, `msf1`) ([ISO/IEC 14496-12](https://www.iso.org/standard/83102.html)) | `video/mp4` | `<video>` |
| WebM | an EBML header (`1A 45 DF A3`) whose DocType is `webm` ([RFC 8794](https://www.rfc-editor.org/rfc/rfc8794), [WebM container](https://www.webmproject.org/docs/container/)) | `video/webm` | `<video>` |
| SVG | UTF-8 text (a BOM allowed) whose first element, after an optional XML declaration, comments, processing instructions and a DOCTYPE with no internal subset (no `[`), is `<svg` with the namespace `http://www.w3.org/2000/svg` | `image/svg+xml` | `<img>` only (“SVG”) |
| Text | valid UTF-8 with no NUL byte, checked over the whole file as it’s copied | `text/plain; charset=utf-8` | a pane of numbered lines (“A long text by its lines”) |

QuickTime is taken because a Mac’s own screen recordings are `.mov` files, and the ISO format is the same; whether a browser plays the codec inside (HEVC, ProRes) is the browser’s, and a file it can’t play shows that, with its download link (“Playback”). Anything else, a PDF, a ZIP, an AVIF or an HTML page, is not taken. An HTML file is valid UTF-8, so it is taken as text and shown as its source, never as a page. A file’s Markdown names it as an image names one today, `![Clip](clip.mp4)`, and it is drawn by its checked type. A `<video>` tag in the Markdown stays text, as today: agent content reaches the DOM only through `h()` and `renderMarkdown()`.

## One file the block can’t take is skipped, not the review

**Decision.** Each file is checked on its own. A file that fails, by its name, its type, a missing path, a path outside the agent’s folders or a pixel limit, is left out, and the review is shown with the rest. Only a call whose block itself is invalid is refused, as today.
- **The agent is told in the tool’s reply,** or, for an agent on a remote host, in the reply its host’s broker gives (below): “Shown. 1 file wasn’t taken: report.pdf: it isn’t a file a review shows (PNG, JPEG, GIF, WebP, MP4, QuickTime, WebM, SVG or UTF-8 text, read from its bytes).” The same words as today’s refusals, one line a file.
- **The person sees it where the file goes:** the place its Markdown names shows the alt text and why, in the review, not a notice. That is the record of what happened, and nothing asks for an answer (developing.md, “Design habits”: no unactionable alarms).
- **The item keeps the skipped file** as `{ name, ref, state: 'refused', why }`, so the place can say why after a reload, and a reviewer agent reading the block sees it too.

## The copy runs in the background

The tool call waits only for each file’s first bytes. The copy into the blob store runs after the call returns, so neither the author nor the person waits on a transfer (the owner’s rule of 28 November 2026, #2064).

```mermaid
sequenceDiagram
  participant A as The author agent
  participant P as Postbox
  participant H as Its host’s daemon, for a remote agent
  participant B as The blob store
  alt an agent on this computer
    A->>P: show_block or update_block with files
    P->>P: open each file in the agent’s folder, check its first 64 KiB
    P-->>A: Shown, with any file not taken named
  else an agent on a remote host
    A->>H: show_block or update_block with files, through the shim
    H->>H: the broker opens each file, checks its first 64 KiB
    H-->>A: queued, with any file not taken named
    H->>P: the call, with each taken file’s transfer id, size and type
  end
  P->>B: the item: each taken file copying
  loop each file, in the background
    alt an agent on this computer
      P->>B: putStream from the opened file
    else an agent on a remote host
      P->>H: file-read the transfer, from an offset
      H-->>P: file-chunk lines, 1 MiB each, at most 4 unanswered
      P->>B: putStream from the chunks
    end
    B-->>P: whole: its SHA-256 and size
    P->>P: block.file: ready, with what its header says, or failed and why
  end
```

- **On a host the check is the broker’s.** `show_block` and `update_block` are `queue` tools there (`TOOL_ROUTES`, `shared/remote-protocol-constants.mjs`): the shim answers once the daemon has recorded the call, and the call reaches Postbox later, perhaps hours later if the laptop was away. So the broker runs `server/media-check.mjs` itself (the module is shared, as `folderFile`’s checks are), names the files it skipped in its own answer, and sends Postbox each taken file’s name, path, size, type and transfer id in place of today’s base64. Postbox checks again on the bytes it copies (below).
- **The file is opened once, at the check.** On this computer `server/agent-files.mjs` checks the path is in the agent’s folders, then opens it, and the copy reads that open file. On a host the broker opens it with `folderFile`’s checks (`O_NOFOLLOW`, `openedInside`) and keeps the open descriptor under a transfer id that only that call’s reply carries. So the copy reads the file that was checked, and Postbox never asks a host for a path: it asks for a transfer the host’s own broker opened (remote-hosts.md, “Security”).
- **The type and the limits come from the bytes copied.** The copy runs the same check again, pixel limits included, on the first 64 KiB it actually reads. An agent can rewrite the file in place after the first check, and a small GIF’s header rewritten to a huge one would pass the pixel limit; so the stored type and facts are those of the hashed bytes, and if they differ from the first check the copy fails as a changed file does (below).
- **The copy reads to the size it had when opened.** A file that grows meanwhile is read to that size; one that shrinks fails with “clip.mp4 changed while Postbox copied it. Send the revision again once it’s written.”
- **Copies queue, a few at a time.** Each agent’s copies run from a queue of their own, 2 at once, so an agent that shows many reviews in a loop can’t run its host or Postbox out of open files. It is a queue, not a refusal: every file still copies.
- **A transfer id** is 128 random bits, bound to the link and the turn whose call opened it, and dropped when its file is canceled or ends. Anything running as the person on the host can already read the file itself (remote-hosts.md, “Security”), so the id isn’t a boundary against agents; the binding keeps one call from reading another call’s transfer.
- **Over the host link** the bytes come as `file-chunk { transfer, offset, base64 }` lines of 1 MiB decoded, pulled by Postbox with at most 4 chunks unanswered per transfer. A large file then never fills a line (16 MiB) or the link’s heap, and the stream lines and snapshots of running turns pass between chunks, which is #2086’s lesson. A dropped link resumes from the last offset Postbox stored. The daemon keeps a transfer’s descriptor until Postbox ends it, or until 10 minutes pass with no read after Postbox has taken the call: the clock doesn’t start while the call waits for Postbox, so a call queued while the laptop is away still copies when it comes back. A daemon that restarts has lost its descriptors, so a transfer it held fails: “The host’s daemon restarted while Postbox copied clip.mp4. Send the revision again.”
- **A copy that stalls is cut off by its progress, never by its total time:** it must move 64 KB every 30 seconds, as every request body does (`BODY_PROGRESS`). A 10 GB video over a slow link takes as long as it takes.
- **Disk:** the copy is refused, and its draft removed, if it would leave less than 1 GB free, as an upload is (`server/upload.mjs`).
- **The result is one stored event per file,** `block.file`, public, carrying metadata only: `ready` with its SHA-256, size and header facts (below), or `failed` with why. The item’s file record before it is `{ name, ref, size, type, state: 'copying' }`, with the size the open file had. A copy’s byte progress isn’t stored or streamed: the place shows “Copying clip.mp4, 1.4 GB” until it is ready.
- **A failed copy tells the author,** in the words above, as a Postbox entry that wakes it, since only the author can send the file again and it may be idle, waiting on its reviewers. The person sees the same words at the file’s place, and nothing asks them for anything.
- **A revision that replaces a file still copying cancels its copy** and removes its draft; it was never shown, so it isn’t kept in `pastFiles`. A conversation deleted mid-copy cancels it too.
- **A restart** marks each file still copying `failed`: “Postbox restarted while it copied clip.mp4. Send the revision again.” It finds them in a public state key, `mediaCopies`, of `{ threadId, itemId, name }` for each copy running, which `block.file` empties, so a restart reads that list and never scans the conversations. The copy isn’t resumed, since the file in the agent’s folder may have changed since it was checked. That costs the author a turn to send the revision again, against the rule that nothing spends an agent’s tokens for nothing (#1975); it is accepted because a restart mid-copy is rare, and a resumed copy of a file that changed would store a file nobody checked.
- **How its blobs are held.** The copy writes a draft and places it under its hash only once it is whole (`putStream`), and the line index the same way. The item’s file record names both only in `block.file`’s `ready`, in the same commit, so a blob is never named before it is whole and never left unnamed after: a copy canceled or failed removes its draft, and a blob already placed that no record came to name is removed as a refused staged put is today (`Blobs.settle`). Once named, the blobs are kept and replaced as a review’s images are today, through `files` and `pastFiles`.
- **What a header says** is read as the copy passes, with no decoding: an image’s width and height (as today); a video’s width, height and duration, and its frame rate when it is constant (an MP4’s video track: `tkhd`, `mdhd` and one `stts` entry; a WebM’s `PixelWidth`, `PixelHeight`, `Duration` and `DefaultDuration`); a GIF’s frame count and total duration (each frame’s delay is the page’s, from `ImageDecoder`, so a GIF of millions of frames stores two numbers); a text’s line count. An MP4 whose `moov` box comes after its media is read the same way, since the copy passes the whole file. The reader skips boxes and elements by their sizes and never buffers one whole: it keeps at most 1 MiB of `moov`, `tkhd`, `mdhd` and `stts`, and an EBML element of unknown size, common in recorded WebM, leaves its facts out. A size that runs past the file’s end fails the copy as a damaged file; it is never an allocation. A fact the header doesn’t give is left out, and the file still plays.

## The route: ranges, and who may read it

**Decision.** The route stays `GET /api/threads/:id/items/:itemId/files/:name?sha=<sha256>`, found the same way (`findReviewFile`: a file on the item’s current revision or its `pastFiles`, every miss the same 404). It serves a file streamed from the blob store, never read whole.

- **Ranges** ([RFC 9110, “Range requests”](https://www.rfc-editor.org/rfc/rfc9110#name-range-requests)): `Accept-Ranges: bytes`, a strong `ETag` that is the file’s SHA-256, `Content-Length` always. One range gets `206 Partial Content` with `Content-Range`; a range past the end gets `416` with `Content-Range: bytes */<size>`; an `If-Range` that doesn’t match the ETag gets the whole file. A request for several ranges gets the whole file as `200`, which the RFC allows: a media element asks for one range at a time, and a multipart answer is code nothing needs.
- **The hash on a range.** A whole read is still checked against its hash as it goes (`Blobs.stream`). A range can’t be, since the hash covers the whole file: a range is checked against the recorded size only, and its bytes are read from the blob, which was hashed as it was written. A blob damaged on disk later plays a damaged frame; it can’t serve another file’s bytes, since the route finds the blob by the hash the item records.
- **A slow reader is cut off by its progress too,** by new code beside `BODY_PROGRESS` in `server/http-server.mjs`, which today holds only request bodies. The answer’s writes must drain 64 KB every 30 seconds, or the connection is closed, which frees its file. A paused `<video>` stops reading once it has buffered enough, so this ends its connection, and the browser asks again with a `Range` when it plays on. There is no limit on a whole answer’s time.
- **Headers by type:**

| | Content-Type | Content-Disposition | Content-Security-Policy |
|---|---|---|---|
| Image, video | the checked type | `inline` | `sandbox; default-src 'none'` |
| SVG | `image/svg+xml` | `attachment` | `sandbox; default-src 'none'` |
| Text | `text/plain; charset=utf-8` | `inline` | `sandbox; default-src 'none'` |

  Every type also gets `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin` (`SAME_ORIGIN_ONLY`, so another site can’t embed it to learn its size or timing) and `Cache-Control: private, max-age=31536000, immutable`, since the URL names the hash.
- **A text’s lines** come from the same route with `&lines=<from>-<to>`, as JSON (`{ from, lines: [string] }`, `application/json`, with the route’s `nosniff`, sandbox policy, `Cross-Origin-Resource-Policy` and immutable cache, since the URL names the hash), up to 2,000 lines and 1 MiB an answer, a line longer than 64 KiB cut there with its length said, so a 2 GB file with no newline is one short answer: the copy writes a line index beside the file, as a blob of its own holding the byte offset of every 1,024th line, named on the file’s record. So line 9,000,000 of a 2 GB log is one index read and one seek, in constant time however long the file is.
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

**Video.** A `<video>` with the browser’s own `controls` (play, pause, seek, volume, full screen), `preload="metadata"`, and no `autoplay` or `loop`, so nothing plays until the person plays it. Postbox adds three controls beside it: back one frame, forward one frame, and “Comment on this frame”, with the keys `,` and `.` for the frame steps while the video has focus. A step pauses the video and seeks by one frame’s duration when the header gave a constant frame rate, or by 1/30 s when it didn’t, and the readout says which: “Frame 312 · 0:10.400” or “0:10.400”. The time shown is the presented frame’s own, from `requestVideoFrameCallback`’s `mediaTime` ([Video frame callbacks](https://wicg.github.io/video-rvfc/)) where the browser has it, else `currentTime`. A video the browser can’t play shows that, with the file’s download link, from the element’s `error`.

**GIF.** A GIF over one frame is drawn into a `<canvas>` by `ImageDecoder` ([WebCodecs, “ImageDecoder”](https://www.w3.org/TR/webcodecs/#imagedecoder-interface)) fed by the route’s stream, so it starts on its first frame before the rest has arrived. It has play and pause, a slider over its frames, and the same frame steps and keys; it doesn’t play until the person plays it. Its frame number is exact, since a GIF’s frames are numbered, and its time is the sum of the delays before that frame. A browser without `ImageDecoder` (feature-detected, never by name) draws the GIF as an `<img>`, playing as browsers play GIFs, with no frame controls; there a comment marks the image as a still one.

**Starting before it has loaded.** Both play while the rest still arrives: the video by the browser’s own range requests, the GIF by the decoder reading the stream. A file still copying can’t play yet: the browser plays only from the blob store, which holds a file once it is whole and hashed.

## Comments on a frame, a point or a box, and a line

**Decision.** A comment on a file stays on the line of the draft that names it, as every comment on a figure does today, and adds `media`, which says which file, and where in it:

```js
media: {
  name: string,     // the file, as the review names it
  sha256: string,   // the file it was made on
  t?: int,          // a video’s or GIF’s frame: its time in ms from the start
  frame?: int,      // its frame number from 0: always for a GIF, for a video with a constant frame rate
  line?: int,       // a text’s line, 1-based
  region?: { x, y, w, h, width, height },  // a point (w and h 0) or a box, in the file’s own pixels
}
```

- **A region is in the file’s own pixels:** an image’s, a video frame’s or a GIF’s width and height from its header, which `width` and `height` must equal, so an agent can crop its own file with it directly. An SVG’s are the CSS px the browser drew it at. Each is an integer up to 16,384 (`MEDIA_REGION_PX`, a new constant in `shared/limits.mjs`), and the region stays inside: `x + w ≤ width`, `y + h ≤ height`. The bound keeps a comment’s numbers sane for the schema and the agent; it limits no file, since an image is already at most 8,192 px a side (`reviewImageSide`) and a video’s frame is the browser’s to decode. The shape is the region of an app’s review (`REGION`, `shared/review-regions.mjs`, whose own bound is `REGION_PX`), with its `version` replaced by the file’s `sha256`, and its `under` left out, since a file has no parts to name. A diagram’s region (#2220) is #2220’s, in its drawing’s units, and isn’t a file.
- **Marking it** works as on an app (#856): a click marks a point and a drag a box, on Postbox’s own layer over the image, the paused frame or the GIF’s canvas, and the arrow keys move and size it from the keyboard. Marking on a video pauses it.
- **How an agent reads it** (`commentAt`, `shared/review-comments.mjs`): “clip.mp4, frame 312 at 0:10.400, box at 640, 360, 200 × 120 px”, or “build.log, line 9,001”. `review_block` takes the same `media`, so an agent can point at a frame or a line too, and it’s checked by the same schema: `review_block` today refuses a region on a Markdown review, and stops doing so for `media`.
- **It follows and goes outdated by its file.** The comment follows its draft line by the rules for a line comment (review-experience.md, “Threads: states, collapse and the comment log”). It becomes outdated when the revision’s file of that name has another SHA-256, or none: a new recording is a new file, and its frame 312 is another picture.
- **Opening it** seeks the video or GIF to its frame and pauses there, scrolls a text to its line, and draws its region.

## A long text by its lines

A text file named in the draft is drawn as a pane 20 lines tall that scrolls through the whole file, its lines drawn as text through `h()`, never as Markdown, and numbered as Lines numbers the draft, and it draws only the lines in view, each page fetched with `&lines=`. A click on a line number comments on that line (`media.line`). A text file is `ready` only once its index is placed, so the pane never asks for lines it can’t find. A text file has no limit of its own: a build log of millions of lines scrolls and is commented on as a short one is.

## The limits that remain, and what each protects

| Limit | Value | What it protects |
|---|---|---|
| Files a revision names | 8 (`LIMITS.appFiles`) | The review’s page and the item’s record stay small: each file is a place on the page and a record in every snapshot |
| A name | letters, digits and `- _ .`, up to 64 (`FILE_NAME`) | The name goes in a URL path and a `Content-Disposition` header unescaped |
| An image’s or a GIF frame’s pixels | 8,192 px a side, 32 megapixels (`reviewImageSide`, `reviewImagePixels`) | The person’s tab: a small file can decode to a bitmap of gigabytes. A GIF’s screen size bounds each frame, since frames are drawn on it |
| Free disk | 1 GB kept free | The person’s disk, and the event log’s next write, as for uploads (#870) |
| A copy’s and an answer’s progress | 64 KB every 30 seconds | A stalled transfer holding a file, a draft and a connection forever; never a total time (#2064, #2022) |
| A host transfer’s idle time | 10 minutes with no read | An open descriptor on the host after Postbox has gone |
| Chunks in flight on the host link | 4 of 1 MiB per transfer | The link’s lines and heap, which carry running turns (#2086) |
| A text answer | 2,000 lines and 1 MiB, a line cut at 64 KiB | One answer’s size and the pane’s memory; the pane asks for what it draws |
| Copies at once | 2 per agent, queued | Open files on the host and here |
| A comment’s region | 16,384 px a side (`MEDIA_REGION_PX`) | The comment schema’s numbers; no file is limited by it |
| Past files an item keeps | 8 (`reviewPastFiles`) | The item’s record, so a page still on an older revision can load its files |

**Removed:** 5 MiB a file (`reviewImageBytes`) and 20 MiB a revision (`reviewImagesBytes`), which held a file whole in memory, and the remote host’s 12 MB in one line. Each existed because the file was read whole; nothing is now. Show_block’s description changes in the same pull request.

**Not added:** no limit on a video’s length, size or resolution, a GIF’s frame count, an SVG’s size or a text’s length. Each costs the person’s disk, which the 1 GB floor bounds, or their tab, which plays it a frame or a page at a time.

## What it rests on

- **Function first** (intent.md): the live test’s three refusals had no risk named for video or a large GIF, and the one risk named for SVG, script, is closed by drawing it as an image.
- **The browser streams media itself** given ranges: `<video>` asks for the ranges it needs, and seeks without the whole file. So streaming is a property of the route and the store, and the page adds no player.
- **The blob store already streams:** `putStream` and `stream` (#870) carry any size at a chunk of memory. The copy and the route reuse them.
- **A host is never asked for a path.** Nothing on a host can reach back to the laptop, and the laptop asks a host only for what its broker opened for an agent’s call (remote-hosts.md, “Security”).

## Tests that hold it

Each fails on the code before its change:
- **The check, by bytes** (`tests/media-check.test.mjs`): each type taken from a fixture with a misleading extension; AVIF and HEIC refused though they are ISO files; an SVG with a DOCTYPE internal subset refused; text with a NUL, or invalid UTF-8 past its first 64 KiB, failed at the copy.
- **One file skipped** (`tests/review-files.test.mjs`): a review with an SVG, an MP4 and a PDF is shown with two files, the PDF’s record says why, and the reply names it.
- **The copy** (`tests/review-media-copy.test.mjs`): a GIF whose header is rewritten after the check to a size past the pixel limit fails its copy; the call returns before a 64 MiB file’s copy ends; a file truncated mid-copy fails with its words; a revision mid-copy cancels it and leaves no draft; a restart marks a copying file failed; a copy short of the free floor is refused and removed; the author’s failure entry wakes it.
- **The host link** (`tests/remote-turns-review-files.test.mjs`, extended): a 40 MiB file crosses in chunks, never more than 4 unanswered, with a turn’s stream lines arriving between them; a dropped link resumes at its offset; a transfer id from another call reads nothing; the broker names a skipped file in its queued answer; a call queued while Postbox is away for longer than 10 minutes still copies when it connects; a daemon restart fails its transfers with their words.
- **The route** (`tests/review-files-route.test.mjs`, extended): `206` with its `Content-Range`, `416` past the end, `If-Range` mismatched gives `200`, several ranges give `200`, a non-member’s range a 404, the headers of each type above, and `&lines=` at the end of a 5-million-line file in the same time as at its start. A response read slower than 64 KB in 30 s is closed.
- **SVG** (`tests/browser/review-media-svg.spec.mjs`): an SVG holding `<script>`, an `onload` attribute and an `<image href>` to a test server draws in Preview and Lines; the script doesn’t run (a global it would set stays unset), the test server gets no request, and navigating to its URL downloads it rather than rendering it.
- **The video** (`tests/browser/review-media-video.spec.mjs`): a WebM larger than the old 20 MiB, made at test time from a small committed WebM padded with an EBML `Void` element past its media, so nothing large is committed. Playwright’s Chromium plays WebM, not MP4’s H.264 ([Playwright, “Browsers”](https://playwright.dev/docs/browsers)), so MP4 is checked by bytes and by the route only. It asserts that the video is `playing` while the bytes the route has sent are less than the file’s size, then pauses it for 35 seconds, past the answer’s progress deadline, and plays on, still playing; then pauses it, steps forward three frames, marks a box, and sends a comment; the agent receives `media` with that frame’s number, its time and the box in the video’s pixels; reopening the thread seeks to that frame and draws the box.
- **The GIF** (same spec): a GIF of 60 frames plays, pauses, steps, and gets a comment whose frame is exact.
- **Both browser runs,** at the normal speed and with `POSTBOX_STREAM_LAG=300`, as for every visible change (AGENTS.md, “The gate”).

## Revisit when

- **A review needs a type this doesn’t take,** such as a PDF, an AVIF or a Matroska file: a type is added to the table with its check by bytes and how it is drawn, and a type that can run anything is drawn the way SVG is.
- **A browser the person uses lacks `ImageDecoder` and they need to step a GIF there:** then a GIF decoder in the page, which is code to own.
- **Agents need a file to play while it is still copying,** for a recording minutes long over a slow link: then the route serves a draft’s written range, which needs the copy’s offset in the state and a draft path the route may read.
- **Reads need the page’s token** (#1610): this route is one of them, and its spec adds the tokenless read’s refusal.
