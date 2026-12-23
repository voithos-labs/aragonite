# Block: List, Tab (indent / nest)

How Tab changes a list item's nesting level, including ordered-list numbering when nesting.

## Tab (indent / nest)

- Tab on a non-first item nests it under the previous sibling, and on the list's first item it does nothing (no previous sibling to nest under): pinned in `src/lib/test/blocks/list/item-tab-keydown.test.ts`
- A blank line between items makes one loose list, so Tab on the first item after the blank line
  nests it under the item above, as in the same list with no blank line. Only that item's lines
  change; the blank line stays where it was, and the rest of its run joins the run above:
  `- a` / blank / `- b` / `- c`, Tab on `b`, gives `- a` / blank / `  - b` / `- c`. The caret
  stays at the start of `b`, and one undo puts it back. A different bullet or delimiter after
  the blank line starts a list of its own, and Tab does nothing there. Every shape is pinned in
  `src/lib/test/blocks/list/tab-across-runs.test.ts` against its tight twin
  - Miss-analysis: every Tab scenario nested an item of a tight list, so none reached a run's
    first item, which the tree holds as a list node of its own.
- In live mode the same: `1. a` / blank / `2. b` / blank / `3. c`, Tab on `b`, gives `1. a` /
  blank / `   1. b` / blank / `2. c`, the runs below counting on
- Tab over a selection inside one item nests the item, as at a caret (over a selection in a plain
  paragraph Tab does nothing)
- If the previous sibling ends with a nested list of the same type, the item is appended to it, at the
  indent of the items already there: beside a sublist indented four spaces or a tab it lands four
  columns in. Every shape is pinned in `src/lib/test/blocks/list/join-indent.test.ts`
  - Miss-analysis: every Tab fixture indented its sublist to the parent's text, so an item that kept
    its own indent looked right.
- Otherwise a new nested list is created at the end of the previous sibling, after everything it
  holds, so a paragraph below its sublist stays above the moved item
- Cursor stays in the indented item at offset 0 (not at end of nested content)
- When the moved item has several paragraphs, the caret lands at the start of its last one
- Focus follows the item through the container mutation, for both nested-list paths (appended to an existing list, or placed in a freshly created one): typing straight after Tab lands at the start of the moved item, never at the position it held before the move
- When the moved item ends in a table, the caret lands at the start of the table's last cell, not its end (#540)
  - Miss-analysis: every Tab scenario moved an item ending in prose, so the table's own reading of the "last child, at its start" offset was never reached

### Ordered list marker on Tab

- When nesting an ordered item, its marker resets to `1.` (new numbering context)
- Subsequent items in the original list renumber

### Tab (indent): ordered list numbering and marker style

- When Tab appends an ordered item to an existing ordered nested list, the appended item continues the nested list's sequence (e.g., joining `[1, 2]` becomes `[1, 2, 3]`, not `[1, 2, 1]`)
- When Tab creates a new nested list, its sole item starts at `1`
- The parent list's items after the removed item are renumbered
