# Feature: Table block, rendering

## Happy paths

- A simple table loads and renders as a grid: each row appears as a row of cells, each cell is its own contenteditable.
- The table has `role="table"`; rows have `role="row"`; header-row cells have `role="columnheader"` and body cells `role="cell"`.
- Clicking inside a cell focuses that cell and places the cursor in it (the click-driven rows in `e2e/tests/blocks/table/navigation.spec.ts` start this way and need the focus to move).
- Header row content shows; alignments parsed and stored in metadata (visible via `__test.dumpTree`).
- The header row draws at the theme's heading weight (`--md-heading-weight`) in source and live mode, and body rows at the text's own weight.
- Column alignment metadata (`left` / `center` / `right`) is applied to each cell in that column as `text-align`, including cells whose source has no leading-space padding. `none` alignment leaves the cell at its inherited default.

## Edge cases

- A header-only table renders with one row, no body rows.
- A single-column table renders without breaking the grid.
- A table with escaped pipes (`\|`) in cells renders the escaped pipe as visible text in that cell (`e2e/tests/blocks/table/cell-inline-rendering.spec.ts` reads it).

## Structural invariants

- The table grid containers (`.table-block`, `.table-row`) have no whitespace-only direct child text nodes. Such a node joins the DOM-to-raw offset traversal (browser/offsets.ts counts every text node, aria-hidden markup included) and shifts a cross-block caret left waiting between blocks, so those blocks' boundaries must stay adjacent.

## User interactions

- Typing in a cell mutates the cell's raw and the document round-trips with the new content (`e2e/tests/blocks/table/cell-input-escape.spec.ts` types into a cell and reads the source back).
- The table coexists with paragraphs above / below: typing in a paragraph above does not disturb the table.

## Error cases

- None: the parser and serializer are tested in unit tests.
