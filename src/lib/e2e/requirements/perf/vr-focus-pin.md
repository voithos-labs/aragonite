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

## A write this person didn't make

These run at the top level, inside a long list and in a long table's cell, in both scrolls, with the write from the host (`edit().commit()`) and from another editor (`applyChanges`).

- Click into a block 60 down, scroll back to the top, and a write puts a block in above block 10: the far block stays mounted and keeps focus. Miss-analysis: the pin rows moved focus or scrolled, and none renumbered the focused block while it was out of view, where the pin read its old index off the page and let it unmount.
- In a long table, the caret's row stays mounted while the view scrolls back to the top, as a block's does. The caret sits in the second column. Miss-analysis: the pin read the focused block's path, and a cell has none of its own, so no row of a table was ever pinned and no row clicked into a cell. The first version clicked the first column, the cell a row measures, which names the row without the row's own element.
- An undo lands the caret in a block 200 down that mounts for it, the view scrolls up a little, and a host's write goes in above block 10: the block keeps focus.

## Miss-analysis

- The only row for the pin letting go was a footnote jump in reading mode, so a plain click never
  showed the far block staying mounted until the next scroll.
