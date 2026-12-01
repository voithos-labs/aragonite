# Feature: a format input no key sent

A script's `execCommand('bold')` (and, by the same input, a browser menu's Bold) asks the browser to
format the selection. The editor writes its marks as Markdown, so it runs the command the format's
chord binds instead: bold is Mod+B, italic Mod+I, underline Mod+U. WebKit announces the format as a
`beforeinput`, which the editor refuses before running the chord's command.

Miss-analysis: every format row pressed a chord, so no row sent a format with no key behind it.
WebKit's was refused as if a key had sent it.

Every row runs in WebKit only: the other engines send no `beforeinput` for a script's format.

## Happy paths

- a script's bold over a word, in source and live: the bytes and the selection Ctrl+B leaves
- the same for italic and Ctrl+I
- a script's bold over a range across blocks: the bytes Ctrl+B leaves over the same range

## Edge cases

- a script's underline or strikethrough, which no chord of the keymap binds: the source is
  unchanged, the word stays selected, no browser element is left in the block
- the host binds Mod+B to the code toggle: a script's bold makes a code span
- the host unbinds Mod+B: a script's bold, and Ctrl+B itself, write nothing and keep the selection

## User interactions

- the selection is drawn by Shift+Arrow, the format sent by `document.execCommand`
- after typing a letter and a script's bold, one undo takes back the bold and the next the letter
