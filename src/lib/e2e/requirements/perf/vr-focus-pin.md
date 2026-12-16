# Feature: the focused block's pin follows focus

A windowed list keeps the block holding focus mounted while you scroll it away, so focus and an
IME composition survive. Once focus moves to another block, the old one is just another block and
unmounts when it's out of view.

Each scenario runs at the top level and inside a long list (a nested window), in the editor's own
scroll and in a page-scrolled host.

## Happy paths

- Click into a block 60 down, scroll back to the top: the far block stays mounted, out of view.
- Then click a block near the top: focus moves there and the far block unmounts, with no scroll
  in between.

## Miss-analysis

- The only row for the pin letting go was a footnote jump in reading mode, so a plain click never
  showed the far block staying mounted until the next scroll.
