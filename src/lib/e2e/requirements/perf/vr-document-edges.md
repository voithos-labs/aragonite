# Feature: asking for the document's end or start gets you there (VR-17)

In reading mode End and Home are the browser's own scroll, aimed at the end the page had when the key went down. Blocks that mount on the way and measure taller than their guesses used to leave the reader short of the bottom, and a second press got there. Now the edge the reader asked for is held while the heights there settle, then let go.

Fixtures: `/test/editor` (the editor scrolls itself), `/test/page-scroll` (the page scrolls) and `/test/plugins?scroll=host` (a scrolling box around the editor), Chromium at 1280 by 720, 60 and 600 paragraphs of uneven length in wide letters, which wrap more than the guess counts. Each row clicks the first paragraph, does one gesture, waits for the scroll and the page height to stop changing, and reads how far the scroll sits from the edge.

Miss-analysis: every windowing row scrolled by writing a position, and none pressed End, so the browser's own scroll, aimed at a stale end, was never driven.

## Happy paths

- One End reaches the end, within a pixel, in every layout at both sizes
- One Ctrl+End does the same
- One Home from the end (focus back in the editor by a click at the end) reaches the top

## Edge cases

- The scrollbar's thumb dragged to the bottom stays at the end while the blocks there measure
- Page scroll, 600 paragraphs: Home from the end reaches the top when the block the click focused has unmounted and the key starts from the page itself

## User interactions

- Control: after End settles, another editor's paragraph appended below through `applyChanges` leaves the last paragraph where it is (the end lets go, it doesn't stick)
- Control: a wheel up right after End isn't pulled back down
- Control: in live mode End moves the caret and the page stays put

## Error cases

- No uncaught page errors during the scroll or the reflow after it
