# Following the newest message

**Where:** The conversation’s transcript, and the topic or side thread in the panel beside it.

## Why it exists

In Dispatch mode you glance at a conversation to see what changed. That only works if the view stays on the newest message while agents work, and stays put while you read something older. “Jump to latest” has to be honest too: a count of new messages when nothing is unread below teaches you to ignore it (#88, #91).

## Expected functionality

- **At the bottom, you stay at the bottom** through anything that changes the transcript: a reply streaming, an item updated in place (its activity, sources, a block answered), a working row coming or going, an app frame growing after it loads, the thread panel opening or closing, and a window resize. The panel’s own transcript does the same.
- **Typing doesn’t push the newest message away.** At the bottom, in the conversation or the thread panel, a draft that grows to several lines keeps the newest message above the composer, and the reply you’re waiting for is still followed, whether you keep the draft or send it and the composer shrinks back (#422, #360).
- **A long live turn stays in view to its end** (#1464). While a reply runs for minutes, its steps fold into “N earlier steps” and its working row comes and goes, so it shrinks and grows back over and over. At the bottom, the newest words and steps stay in view the whole turn: the room held below the reply after a shrink is given back as it grows, so it’s never more than one shrink, and the page never scrolls into empty room. Nothing but your own scrolling leaves the bottom, so a shrink and regrowth in the same moment never stops the view following.
- **Scrolled up, nothing moves you.** Only your own scrolling up (wheel, trackpad, keys or dragging the scrollbar, even over an app) leaves the bottom. After that, new messages, streaming, an item or app above you growing, a resize, and opening or closing the panel all leave the message you’re reading where it is.
- **What you read or point at holds still** (#1326). Scrolled up, the line at the middle of the view, or under the pointer when it’s over the conversation, stays within a pixel while agents stream above it, a review above moves to the end, an app above or between grows, or a picture above it in the same reply loads. At the bottom, a new reply still scrolls in, but not while a click is on its way: once the pointer has moved onto a button, a link or an app, or pressed, that holds until the click is done, then the view goes on to the newest message. A press, or a pointer resting on a button, holds even while a reply beside it is still being laid out (#1632).
- **Jump to latest · N new** appears only while you’re scrolled up and new messages arrive below. It counts them, including one that arrives in the very moment you scroll up (#341), and it goes, with its count, as soon as you reach the bottom by any means: the pill, the wheel, End, or dragging.
- **The pill scrolls smoothly**, with motion allowed, all the way to the end, even over a long room whose older messages draw for the first time on the way down: no snap partway, and it ends following (#712a). Turning the wheel during it stops it where it is, and you’re reading there.
- The pill floats just above the composer and takes no room, so showing or hiding it never moves the page. It shows only while the end is further below than the pill’s own height, so it never sits over the working rows or the end of the last message.
- **A card at the bottom stays still.** When what follows the newest message shrinks (a working row going away, a card getting shorter once answered, the composer), the transcript keeps its height instead of pulling everything down, so a button you’re about to click doesn’t slide out from under the pointer. The space fills with the next message, or goes when the window’s width changes.
- **Scrolling up a long room doesn’t stop while older messages load** (#2101). The page asks for them before you reach the last ones it holds, and they join above what you read without moving it or drawing it again. Slower than you scroll, the view waits at the top of what’s loaded and goes on from there when they arrive. Home, End and a jump don’t wait for them, and a message above the view that changes height as they arrive doesn’t move what you read (`npx playwright test scroll-ahead`).
- **Home and End go to the top and the end at once**, in any room, long or short (#866, #1884). Postbox moves the view itself rather than leaving it to the browser’s smooth keyboard scroll, which a write of the page’s ended partway in a long room and which once did nothing at all in a short one. They stay where they belong to something else: a field or a select, an editable block, a widget that moves its own choice, another scroller you’re in (Work, a command’s output, a side panel), and Ctrl+Home or Shift+End. In a dialog, a pinned hover card included, they move a field or a scroller in it, after a click there too, and never the conversation behind it.
- Every browser behaves the same: the browser’s own scroll anchoring is off, and Postbox keeps the place itself.
- **A press holds what loads above it until the press ends** (#2727, #2776). A picture or a diagram that loads while you press a button below it keeps its place, so the click lands. The press ends as a mouse, a pen or Space lifts, or at a tap’s click. A touch that gets no click ends it 350 ms after it lifts, once nothing else you pressed with is down. No press holds longer than 3 seconds. A finger resting elsewhere on a phone doesn’t hold a running reply you tap.

## Steps to reproduce

1. Run `npx playwright test transcript composer-grow scroll-frame` (`tests/browser/transcript.spec.mjs`, `composer-grow.spec.mjs` and `scroll-frame.spec.mjs`). The transcript spec drives a long room with real wheel and mouse input: streaming, patches, an app growing from 200 to 700 px, the panel and a resize at the bottom; the same changes scrolled up; and the pill. composer-grow types a six-line draft with the keyboard, at 1280 and 375 px and in the thread panel, kept or sent. scroll-frame scrolls up and hands the page a reply in the same moment, which a real reply does only now and then.
2. Run the demo (`node tools/demo.mjs --port 4180`) and open <http://127.0.0.1:4180/> while it plays. In “Asset explorer”, stay at the bottom while @librarian streams and its app loads.
3. Scroll up a little while an agent works, wait for two messages, then scroll back down with the wheel.
4. Open a thread from an older message while scrolled up, then close it.
5. At the bottom, type a six-line draft with Shift+Enter while an agent replies, then send it.
6. Run `npx playwright test view-held-live` (`tests/browser/view-held-live.spec.mjs`): a running reply that shrinks and grows back eight times, and a shrink and regrowth in one frame with no input, at the bottom.
7. With real agents, in a room of three, ask one for a task of many commands, such as checking 30 shops’ prices, and stay at the bottom, without touching the page, until its turn ends. Meanwhile the others work in side threads, so the rail’s rows change too.
8. Run `npx playwright test page-edge-keys window-far` (`tests/browser/page-edge-keys.spec.mjs`, `window-far.spec.mjs`): Home and End in a short room and a long one, and End left to the composer, a select, an editable block, Work, a command’s output and Settings. By hand: in a room of a few dozen messages, click a message, press Home, then End; open Work, click in it and press End; open Settings and press End.
9. Run `npx playwright test hold-still` (`tests/browser/hold-still.spec.mjs`): reading mid-room while a reply streams above, a review moves to the end, an app grows and a picture loads; a choice’s button under the pointer while an app above it grows; and at the bottom, a choice’s button while replies arrive and between pressing and letting go, with a press or a resting pointer beside a reply still being laid out. With real agents, the end-to-end [hold still scenario](../../e2e/scenarios/holdstill.md).
10. Run `npx playwright test load-press load-press-tap load-press-touch live-press` (`tests/browser/load-press-touch.spec.mjs` and its neighbors): Space, a mouse or a pen held on a choice while a touch elsewhere lifts with no click, a press that follows a touch held almost 3 seconds, a touch that scrolls, and a finger resting outside a running reply while another taps it. By hand on a phone, rest one finger beside a running reply and tap “N earlier steps” with another.

**Pass if:**
- At the bottom, the newest message never drifts out of view, and a card’s buttons don’t move when the working row below it goes away.
- Scrolled up, the message you’re reading doesn’t move, including when the panel opens or closes.
- The pill shows the right count, and disappears the moment you reach the bottom without clicking it.
- In a long room, scrolled to the top, the pill glides to the newest message without jumping, and a wheel turn during the glide leaves you where it stopped (`tests/browser/view-skipped-smooth.spec.mjs`).
- With the draft growing and after sending it, the newest message and the agent’s reply stay above the composer.
- Nothing you read or point at moves while agents work, and a click lands on what you aimed at.
- In step 10, a picture keeps its place while the mouse, the pen, Space or the last finger is still down, and takes its height once the press ends; the reply’s new steps land a moment after the tap lifts, with the other finger still down.
- Home lands on the first message and End on the newest, in a short room as in a long one. End in Work scrolls Work, and End with Settings open leaves the conversation where it was.
- Through the whole long turn of step 7, the reply’s newest step and words stay on screen. The view stays following (`data-view-mode="following"` on the transcript), there’s never more than a shrink’s worth of empty room below the reply, and the page never shows only empty room above the composer.

## Related

- [Working row](working-row.md)
- [Agent-written app](../agent-apps/app-frame.md)
- [Topic thread panel](../panels/topic-thread-panel.md)
