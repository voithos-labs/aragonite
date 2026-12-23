# Feature: What is drawn over the blocks stays on what it marks

A plugin's `view.overlay` and `view.pin`, the link card and a selected picture's ring are drawn beside the blocks, not inside them, so nothing moves them but the editor. Each goes along with its character, its link or its picture whatever moved the text. Every row draws first, checks that the text then moved, and holds the element within 1.5 px of where it belongs.

Miss-analysis: the three kept a list each of what moves them, and each list had tests for what was on it. No test ran one list's entries past the other two, so a growing header moved none of the three (160 px off), a picture loading above left the card behind (110 px), a scrolling box, a late font and shown markers left the overlay (24, 34 and 32 px), a formula showing its source left the card (24 px), and markers hiding left the ring (211 px).

## Happy paths

For the overlay, the pin, the card and the ring alike:

- A box inside the document scrolls (a quote a host's CSS gave a height): it goes along with its text
- A late font moves the text along its line while every block keeps its height: it goes along
- The host's header grows: it goes along
- A picture above it finishes loading: it goes along
- The shorter of two pictures on its line lands last, so nothing changes size: it goes along
- Blocks above window in and out as the editor scrolls, and as the page does in an editor that has no scroller of its own: it stays on its mark at every step, and an overlay or a pin whose block left the window is hidden. Miss-analysis: every windowing row scrolled the editor, whose own scroll ran the card's and the ring's measure; with the page scrolling both ended 66 px off

## Edge cases

- An overlay or a pin on text that a scroller inside the document has scrolled out of view hides, and is back once the text is: down a quote with a height, sideways along a code block's long line, and on a carousel's slide as it steps on. Before, it was drawn outside the box, over whatever stood there

## User interactions

- In preview-inline, a click into `**bold**` shows its markers and pushes the rest of the line right: the overlay and the pin go along
- In preview-block, a selected picture's alt field takes the focus, so the block's markers hide and the picture moves back: the ring goes along
- In live mode, an arrow walks from a link with its card open into the formula before it, whose source is wider: the card goes along
