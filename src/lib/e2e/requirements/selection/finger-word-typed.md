# Feature: Typing over a long-pressed word

A long press or a double tap makes the word the editor's own selection. Typing over it writes what
typing over the same word selected with a mouse writes: the block's own write, its markers kept.
Composing over it writes what composing over the mouse's word writes, committed or abandoned.
Every row runs on a touch screen in Chromium.

## Happy paths

- Double tap the text of `# head` and type `Q`: `# Q`, the heading kept, in source and live mode.
- Double tap the text of `a **bold** c` in live mode and type `Q`: `a **Q** c`, the bold kept.
- Double tap the text of `heading` over a `====` underline and type `Q`: `Q` over the underline,
  still a heading, in source and live mode.

## Edge cases

- In a file with no final line break, `above` then `pq`: double tap `pq` and type `y`. The file
  reads `above` then `y`, still with no final line break.
- In an unclosed code fence holding `pq` on the file's open last line: double tap `pq`, press
  Enter, then type `y`. The `y` lands on the line Enter opened, as in the same file with a final
  line break.

## User interactions

- Double tap the text of `# head` in live mode and compose `か`, committing `漢`: `# 漢`.
- Double tap the word, compose `か`, then commit `漢` or abandon. The bytes equal those the same
  composition leaves over the word double-clicked with a mouse, in source and live mode, for:
  - a bold run's whole text, `a **bold** c`: committed, `a **漢** c`
  - an italic run's, `a *ital* c`: committed, `a *漢* c`
  - a code run's, ``a `code` c``: committed, ``a `漢` c``
  - a setext heading's text over `====`: committed, `漢` still over the underline
  - a code block's word: committed, `漢` in its place
  - an open last line, `above\n\npara` with no final line break: committed, `above\n\n漢`
- One Ctrl+Z after composing `漢` over the bold run's word in live mode puts back `a **bold** c`.
- Double tap the text of `a **bold** c` in live mode, then send `Q` with no key (a soft keyboard's
  letter), or a forward delete with no key (macOS's Ctrl+D): the bytes equal those `Q` or Delete
  leaves, and the range ends. The browser's hidden caret sits at the word's end, before the hidden
  `**`, and its forward delete aims past those markers.
- Double tap `wrold` in `wrold beta`, then send what Gboard sends for a suggestion tap: its caret
  moved, a delete with no key aimed past the word, then text. The word as typed (a caret after the
  space, the space deleted, a space typed) leaves `wrold beta`. The correction (`rold ` selected,
  deleted, `orld ` typed) leaves `world beta`. Either way the range ends.

Miss-analysis: the finger's word was only typed over on a plain word, where removing it first and
typing after lands the same, and no row typed over a whole text inside markers.

Miss-analysis, for the compositions: the one composition row held a heading's text, where the
place a typed letter leaves survives the letter taken back out, so no row composed over a run or
setext text, whose emptied place reads back as another block.

Miss-analysis, for input with no key: the device rows sent only backward deletes and text, and
Chromium's scripted delete carries no target, so no row sent a forward delete whose target starts
at or past the word's end, which read as aimed past the word.

Miss-analysis, for the open end: the open-end twin rows held a finger's word under a delete only,
and the typing rows ran in files that end in a line break, so no row typed over a finger's word on
a file's open last line.
