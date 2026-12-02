# Feature: a format input no key sent

A script's `execCommand('bold')` (and, by the same input, a browser menu's Bold) asks the browser to
format the selection. The editor writes its marks as Markdown, so it runs the command the format's
chord binds instead: bold is Mod+B, italic Mod+I, underline Mod+U. WebKit announces the format as a
`beforeinput`; Chromium and Firefox apply it first and say so in an `input`, which the editor reads
back as no change to the text. Either way the answer is the key's. A script command that changes
no text and has no chord (a colour, a list, a link) writes nothing and keeps the selection.

Miss-analysis: every format row pressed a chord, so no row sent a format with no key behind it.
WebKit's was refused as if a key had sent it, and Chromium's and Firefox's read-back wrote the
unchanged text with one caret, collapsing the selection.

## Happy paths

- a script's bold over a word, in source and live: the bytes and the selection Ctrl+B leaves
- the same for italic and Ctrl+I
- a script's bold over a range across blocks: the bytes Ctrl+B leaves over the same range
  - WebKit only: Chromium and Firefox send no event for a script's format across blocks
- a script's bold in a table cell, a paragraph in a quote, a code block and a callout's title
  row: the bytes and the selection Ctrl+B leaves there (in a code block and a title row, none)

## Edge cases

- a script's underline or strikethrough, which no chord of the keymap binds: the source is
  unchanged, the word stays selected, no browser element is left in the block
- the host binds Mod+B to the code toggle: a script's bold makes a code span
- the host unbinds Mod+B: a script's bold, and Ctrl+B itself, write nothing and keep the selection
- a script's colour, list, link or format removal over a word: nothing written, the word stays
  selected, no browser element is left
- Ctrl+U, then a script's bold: the word turns bold

## User interactions

- the selection is drawn by Shift+Arrow, the format sent by `document.execCommand`
- after typing a letter and a script's bold, one undo takes back the bold and the next the letter
