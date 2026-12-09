# Feature: Removing a long-pressed last line

A double tap on a block's last line, when that line is one word under other text, makes the word the
editor's own selection. Removing it keeps the emptied line the block's own, with the caret on it, as
the same removal over a mouse's selection does, so a letter typed next lands on that line. Every row
runs on a touch screen in Chromium.

## Happy paths

- Double tap `b` in `a\nb\n\nnext`, press Backspace, type `x`: `a\nx\n\nnext`, one paragraph over
  the blank line, in source and live mode.
- Double tap `b` in `> a\n> b\n\nnext`, press Backspace, type `x`: `> a\n> x\n\nnext`, the letter on
  the quote's second line, not joined to `a`.
- Double tap `two` in `- one\n  two\n- three`, press Backspace, type `x`: `- one\n  x\n- three`, the
  letter on the item's second line.

## Edge cases

- Double tap `two` in `- one\n  two` (no final line break), press Backspace, type `x`:
  `- one\n  x\n`, the letter on the item's second line, which keeps its break as the same removal
  over a mouse's selection keeps it.
- Double tap `b` in `> a\n> b` (no final line break), press Backspace, type `x`: `> a\n> x\n`.
- Double tap `omega` in `alpha\` / `omega` / (blank) / `next`, press Backspace, type `x`:
  `alpha\` / `x`, the hard break kept with the letter on its line. With Shift+Enter instead of
  Backspace, two breaks: `alpha\` / `\` / `x`. Source and live mode. Miss-analysis: the reopen ran
  only in the block's own write, and the finger's removal lands through the range core, so no row
  emptied a line under a break with a finger.

Miss-analysis: the finger's rows asserted bytes after the removal alone, which a splice leaves right,
so no row typed after it, where the splice had read the emptied line as a blank line between blocks.
The open-end rows came later: every row had a final line break, so none saw the open end take the
break off a container's emptied line and the letter open a paragraph.
