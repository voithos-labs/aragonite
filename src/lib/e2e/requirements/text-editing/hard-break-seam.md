# Feature: a hard break where Enter would split

Shift+Enter cuts where Enter would cut at the same caret: at the end of a line with a soft line
break after it, the hard break takes that line break's place, and past a bold or a link that ends
at the caret, so the closer stays on its line. Every row types a letter after the break.

Miss-analysis: every hard-break row broke mid-line, and none broke at the end of a line a soft line
break follows, the one place Enter's cut takes a byte.

## Happy paths

- `one` then `two` on the next line, the caret at the end of `one` (End), Shift+Enter, then `x`:
  `one\` then `xtwo`, one paragraph, in source and live mode.
- `*oneo*` then `two`, live mode, the caret at the end of `oneo` (End), Shift+Enter, then `x`:
  `*oneo*\` then `xtwo`, the emphasis closed on its own line.
- `[oneo](u)` then `two`, live mode, the same: `[oneo](u)\` then `xtwo`.

## Edge cases

- `*oneo*` then `two`, live mode, the caret inside `oneo`, Shift+Enter, then `x`: the break goes in
  at the caret, the emphasis spanning it.
- `one` ending in two spaces, then `two`, the caret at the end of `one` (End), Shift+Enter, then
  `x`: the two spaces stay, and `x` goes on a line of its own between them and `two`, in source and
  live mode.
  Miss-analysis: the kept-break rows ended the line in a backslash, never in the two spaces that are
  the other hard break, and live mode puts the caret before those spaces.

## A break whose line leaves its block

Every route that ends a block at the line after a backslash break drops the backslash, so the bytes
match the same gestures after a soft line break (`ab` then `cd`, no backslash). Each row starts with
the caret at the start of `cd` and types `x` after the gesture, so the caret is checked too.

Miss-analysis: every hard-break row kept the break's line in its block; none ended the block there,
and only the write that deletes that line's text had the rule.

- Enter, in a paragraph, a list item, a quote and a setext heading, source and live mode, and in a
  CRLF paragraph: the soft-break twin's bytes.
- `# ` typed there, and Enter then Backspace, the same blocks and modes: the twin's bytes.
- `- ` and `> ` typed there, and Mod+2, in a paragraph: the twin's bytes.
- `# y` pasted there, the same blocks and modes as Enter, and `insertMarkdown` of it in a
  paragraph: the twin's bytes.
- `awdo`, the caret at its start, Enter, Shift+Enter, Enter: the bytes Enter twice gives.
- The every-shape gestures in a paragraph below another block: the twin's bytes.
- Undo after Enter or a paste there: the backslash back, the bytes as loaded; redo drops it again.

## Controls

- `ab\` ending its block, Enter at its end: the backslash stays, since no line followed it.
- `ab\` then `cd`, Enter at `cd`: both backslashes stay, an even run being no break.
- Shift+Enter at the start of `cd`: a second break goes in, the first kept.
- `cd` selected and deleted: the break goes with it, the caret on its open line.
