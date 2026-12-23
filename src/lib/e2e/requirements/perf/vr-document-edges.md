# Feature: asking for the document's end or start gets you there (VR-17)

In reading mode End and Home are the browser's own scroll, aimed at the end the page had when the key went down, and blocks that mount on the way can measure taller than their guesses. The edge the reader asked for is held while the heights there settle, then let go, so one press gets there. Only a scroll the browser really makes starts that hold: some of these keys scroll nowhere in some browsers.

Fixtures: `/test/editor` (the editor scrolls itself), `/test/page-scroll` (the page scrolls) and `/test/plugins?scroll=host` (a scrolling box around the editor), a 1280 by 720 window, 60 and 600 paragraphs of uneven length in wide letters, which wrap more than the guess counts. Each row clicks the first paragraph, does one gesture, waits for the scroll and the page height to stop changing, and reads how far the scroll sits from the edge.

Miss-analysis: every windowing row scrolled by writing a position, and none pressed End, so the browser's own scroll, aimed at a stale end, was never driven.

Miss-analysis, the other engines: the rows ran in Chromium alone, where a scroll event arrives soon enough to start again a hold let go too early, and every edge key scrolls. WebKit on Linux stopped 29 to 66 px short, its Ctrl+End left a hold behind that a later write took to the end, and Home could stop just above the block the click had focused.

## Happy paths

- One End reaches the end, within a pixel, in every layout at both sizes
- One Ctrl+End does the same (Cmd+Down on macOS)
  - Skipped on WebKit off macOS: Ctrl+End scrolls nowhere there (`skipUnlessSupported`)
- One Home from the end (focus back in the editor by a click at the end) reaches the top

## Edge cases

- The scrollbar's thumb dragged to the bottom stays at the end while the blocks there measure
- Page scroll, 600 paragraphs: Home from the end reaches the top when the block the click focused has unmounted and the key starts from the page itself

## User interactions

- Control: after End settles, another editor's paragraph appended below through `applyChanges` leaves the last paragraph where it is (the end lets go, it doesn't stick)
- WebKit: Ctrl+End scrolls nowhere, and after a drag of the scrollbar's thumb a second later, a peer's write above the view doesn't take the page to the end
- Control: the wheel turned up after End, until the end is 1,000 px away: each turn leaves the page further up and nothing pulls it back down. One turn can stop short on Linux WebKit, which animates the wheel and drops the animation at a height correction (0.12.0 too)
- Control: in live mode End moves the caret and the page stays put

## Error cases

- No uncaught page errors during the scroll or the reflow after it
