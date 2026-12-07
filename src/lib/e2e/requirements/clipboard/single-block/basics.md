# Feature: Single-block clipboard, basics

## Happy paths

- Select text via Shift+Arrow then Ctrl+C, paste at end of block: appends the copied text
- Paste at start of block: prepends
  - Miss-analysis: both paste rows copied the whole block, so the result read `StartStart` at
    either end and a paste that landed at the wrong end still passed.
- Select text then Ctrl+V: replaces selection with clipboard content
- Select text then type characters: replaces selection with typed text

## Edge cases

- Ctrl+X then undo: text restored
- Ctrl+C does not modify source
- Ctrl+C over a caret leaves the clipboard as it was: a paste after it gives the earlier copy
  - Miss-analysis: the rule that a copy of nothing writes nothing lived on the menu's route
    only, and no row copied with nothing selected.
- Ctrl+X on empty selection: no-op

## User interactions

- Shift+Arrow select, Ctrl+X, move to another block, Ctrl+V: text moves (the cut removes the selected text)
- Ctrl+A selects block content natively; multi-character typeText after select-all replaces content

## Error / degenerate cases

- Paste of single-line content stays inline, block count unchanged
