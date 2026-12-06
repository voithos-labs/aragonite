# Feature: Table block, pointer selection

## Happy paths

- Drag from cell A to cell B in the same table enters cross-block selection (data-painted-range on editor root).
- Shift+click from cell A to cell B in the same table enters cross-block selection.
- Drag from a cell out of the table into a paragraph below enters cross-block selection.
- Drag from a paragraph above into a table cell enters cross-block selection.

## Edge cases

- Drag inside a single cell does not enter cross-block selection and paints no overlay.
- Drag from cell A to cell B then back to cell A leaves cross-block selection off.
- Ctrl+Shift+End from a body cell of a small (unwindowed) table, then collapse-to-end (ArrowRight): the caret lands in the last cell, not at a stray linear offset on the grid.

## Error cases

- Ctrl+Shift+End from a body cell, then ArrowLeft (collapse-to-start) then type: the table body survives (no range-replace wipe) and the character lands in the anchor cell. A regression test for the cell dispatching cellKeydownPlan before cross-block.
- Ctrl+Shift+End from a body cell, then ArrowDown then type: the table body survives and the text lands in a paragraph opened below the table, as a caret's ArrowDown from the last cell does. (The cell plan takes ArrowDown whatever the state, so it wiped where ArrowRight got away with it.)
- Repeated Ctrl+A presses in a cell (cell → document, a third press changing nothing) leave the whole document selected: putting cross-block first must not break the stepped select-all.
