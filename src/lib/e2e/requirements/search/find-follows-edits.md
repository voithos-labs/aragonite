# Feature: The find bar follows edits block by block

With the find bar open, the editor matches again only the blocks an edit changed. The tally and the marks must still count every match the document holds after any edit.

## Happy paths

- With `cat` found, typing ` cat` at a block's end, Enter inside a block that holds two matches, Backspace joining it back, and undoing both: after each, the tally and the painted marks count every `cat` in the document
  - Miss-analysis: the bar rescanned the whole document on every edit, so nothing tested which blocks it read again, and the per-block kept matches had no route to go wrong on.
- With `cat` found, pasting two blocks that hold three matches, then moving the first block down with Alt+ArrowDown: the tally and the marks count every `cat` in the document
