# Feature: Keyboard block reorder (Alt+ArrowUp / Alt+ArrowDown)

Alt+ArrowUp / Alt+ArrowDown moves the focused reorder unit one position among
its siblings. The unit follows from the caret's path: a top-level block at the
document level, a list **item** (not its inner paragraph) under a list, a
blockquote child under a blockquote. Where that unit has no sibling on that side, the
move takes the nearest block around it that has one: a quote's last child moves the quote, a lone
list item moves its list. A container whose children can't trade places (an admonition, a details,
a callout) moves whole from anywhere inside it. The move is one undo step and the node keeps its
identity across it. The caret keeps its place in its own text, whatever moved: the next typed
character goes where it would have gone before the move.

The chord must not move the caret (it is not arrow navigation) and must work
whether or not the drag handles are turned on.

## Happy paths

- Alt+ArrowDown on a top-level block moves it below its next sibling; the caret keeps its
  place, so the next typed character lands where the caret was in the moved block.
- Alt+ArrowUp on a list item at index >= 2 moves the item (not its paragraph)
  up one position among the list's items.
- Alt+ArrowDown on the first list item moves it down one position.
- Alt+ArrowDown on item 9 of a ten-item ordered list, and Alt+ArrowUp on item 10, renumber the
  moved item between `9. ` and `10. `; the next typed character lands at the caret's place in the
  item's text, however long the new marker is.
- Alt+ArrowUp in `8. a / 9. b / 10. c`, on `c` or on `b`: the list still starts at 8
  (`8. a / 9. c / 10. b`, `8. b / 9. a / 10. c`), the first item's number staying with the list.
  - Miss-analysis: every ordered fixture started at 1, where a renumber that restarts the list
    at 1 writes the bytes it read.
- Alt+ArrowUp on a blockquote child moves it up among the blockquote's children.
- Alt+ArrowDown on a focused fenced code block moves the whole block below its
  next sibling; a single undo restores the source as it was before the move.
- Alt+ArrowUp on a focused thematic break moves it above its previous sibling.

## Moving what holds the block

- Alt+ArrowDown in a quote's only child moves the quote below the next block; Alt+ArrowUp moves
  it above the previous one.
- Alt+ArrowDown in a quote's last child moves the whole quote.
- Alt+ArrowDown on a lone list item moves its list; on a list's last item, the whole list.
- Alt+ArrowDown on a nested list's only item moves the item that holds the nested list.
- A loose list (a blank line between items) is one list to the move, though each run is a list
  of its own in the tree: Alt+ArrowDown on an item at a run's edge trades places with the next
  run's first item across the blank line, each run keeping its spacing and an ordered list
  renumbered; on the whole list's last item every run moves past the block below together.
  - Miss-analysis: every list fixture was tight, so a loose list's items, each alone in its run,
    never met the move at all.
- After each, the next typed character lands where the caret was in its text, and one undo after
  that character's undo restores the document.
  - Miss-analysis: every reorder row pressed the chord on a block with a sibling to trade places
    with, so a block with none (a quote's only line) moving nothing was never seen.

## Edge cases

- A single undo after a reorder restores the source exactly as it was before the move.
- Alt+ArrowUp on the first block of the document does nothing (no move, no error, no undo
  entry).
- Alt+ArrowUp on a heading flush between a paragraph and a table, with no blank line on either
  side: the paragraph and the table close up flush, and the table stays a table, since it interrupts
  the paragraph as a heading would (regression #479: the two read back as one paragraph;
  miss-analysis: the move tests that checked the pair left behind all had a blank line on one side
  of the moved block).

## Pinned below the browser

These moves run without a page, through the reorder action or the tree operation under it:

- A move that would leave a divider flush under a paragraph writes a blank line between them, so
  the rule doesn't read as the paragraph's setext underline
  (`test/tree-operations/reorder-lands-whole.property.test.ts`,
  `test/tree-operations/reorder-vacated-join.test.ts`).
- A paragraph moved up out from under an HTML block leaves a blank line before the quote below, so
  the quote and the list after it don't reload as HTML text
  (`test/editor-actions/reorder-seam-undo.test.ts`,
  `test/tree-operations/reorder-blank-line-ended.test.ts`).
- A heading moved up past a paragraph, with a blank line between the two and a table flush under
  the heading, leaves the paragraph and the table flush, as it would a heading or a fence there
  (`test/tree-operations/table-lands-as-heading.test.ts`, which runs every move and removal that
  leaves a table under a paragraph beside those twins).
- Inside a quote, the HTML move leaves a blank quote line, so the nested quote stays a quote, and
  the table lands flush as above (`test/editor-actions/reorder-in-container.test.ts`).
- In a document with no final line break, in LF and in CRLF, Alt+ArrowUp on the last block and
  Alt+ArrowDown on the block above it keep the two blocks on lines of their own: the block that
  gains a follower ends its line in the document's line ending, and the block that becomes last
  gives up its ending (`test/editor-actions/reorder-unterminated-tail.test.ts`).
- A move down from the last item of a list alone in the document does nothing
  (`test/editor-actions/reorder-action.test.ts`). Which block a move takes, row by row, is
  `test/tree-operations/nudge-unit.test.ts`.

## User interactions

- A real keyboard chord (`Alt+ArrowUp` / `Alt+ArrowDown`) on a focused block.
- Plain ArrowUp/ArrowDown still navigate the caret across block boundaries;
  the Alt modifier is what chooses reorder over navigation.
