# Feature: The find bar follows edits block by block

With the find bar open, the editor matches again only the blocks an edit changed. The tally and the marks must still count every match the document holds after any edit.

## Happy paths

- With `cat` found, typing ` cat` at a block's end, Enter inside a block that holds two matches, Backspace joining it back, and undoing both: after each, the tally and the painted marks count every `cat` in the document
  - Miss-analysis: the bar rescanned the whole document on every edit, so nothing tested which blocks it read again, and the per-block kept matches had no route to go wrong on.
- With `cat` found, pasting two blocks that hold three matches, then moving the first block down with Alt+ArrowDown: the tally and the marks count every `cat` in the document

## Edge cases

Each row checks the tally and the marks against what the bar finds once closed and opened again, which searches the whole document afresh.

- Enter in a block, Backspace joining two blocks, a paste of several blocks, a cut across blocks and a block moved down, each then undone and redone: the bar matches as a fresh search does
  - Miss-analysis: the rows above edit with undo but never redo, a cut or a many-block paste, the shapes whose changed-block lists differ most.
- Typing in a table cell, Enter and typing in a quote inside a list, and typing in a document with CRLF line ends: the bar matches as a fresh search does
- Case folds that change length or read context (`İ`, `ß`, a Greek final sigma), typed into a block and then searched for: the bar matches as a fresh search does
- With Whole word on, a word grows past a match; with Regex on, `^cat` as Enter splits a line before a match: the bar matches as a fresh search does

## Error cases

- Replace pressed three times in one task on three matches in one block, with a longer word: each match is rewritten once, at its offsets after the write before it
  - Miss-analysis: Replace was only ever pressed after the last one settled, so a stale offset read straight after a write could not show.
- Replace All straight after typing a new match: the new match is rewritten too
