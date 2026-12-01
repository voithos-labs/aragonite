# Feature: paint follows the keystroke, not the typing batch

A block asks for its paint again once its bytes change, and every keystroke changes them, not
the undo batch, which groups a burst of typing into one entry. Paint that waited for the burst
to end would serve the previous bytes' marks, and the overlays would measure those stale
offsets, so marks visibly drag behind the text the user just moved.

The occurrence highlight steps aside on purpose: its marks hide on the keystroke and come back
once typing pauses, on the words where they now sit, so the ask is read off a probe paint of
its own instead.

Scenarios run on `/test/plugins?seed=hloccur-memo`; the ask row lists a probe paint through
`window.__test.docPaint` that counts each time a block asks for it. Block [0] is the paragraph
`alpha beta alpha`, so a caret on the first `alpha` paints two overlays in it.

Playwright's fake clock is installed and paused once the caret is placed, so no timer in the
page fires until the scenario advances it, while the runner's own retries keep their real
clock. That is what makes both halves deterministic instead of a race against the typing
pause: the marks coming back needs the wall-clock pause that a frozen page only gets when the
spec hands it over.

Miss-analysis: every decoration spec awaited its assertion through Playwright's default
expect timeout, which is longer than the typing pause, so a refresh that arrived one typing
pause late always passed. The step-aside half went missing a second way: the occurrence
specs asserted marks after a click and never typed through one, so "highlighted while you
type" was never a scenario anyone wrote down. The word rects were then measured through the
overlay's own offset mapping, so an overlay drawn off its word matched its own reference.

## Happy paths

- typing a space in front of the anchored word, with the clock frozen, clears every overlay
  in the block: the marks step aside for the burst
- advancing the frozen clock past the typing pause paints the overlays back onto the words they mark: every overlay's left and right edge
  sits within a pixel of the word's painted text, measured off the text node itself rather
  than through the offset mapping the overlay paints with, and no extra overlay is painted
- the same keystroke asks the probe paint of the typed block exactly once within two frames of
  frozen clock, far short of the typing pause, so the paint followed the bytes without waiting
  for the pause or the undo batch

## Edge cases

- the word's own rect moves in the same frozen-clock window: a word that had not moved would
  mean the page stopped rendering rather than the marks stepping aside (the liveness half of
  the reference check, asserted before the empty overlay set)
- a stale mark re-measures into more overlays than there are words, because the typed
  character re-fragments the text nodes its offsets land in, so the count is asserted
  alongside the coverage once the marks are back
