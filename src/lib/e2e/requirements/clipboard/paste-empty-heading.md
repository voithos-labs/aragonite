# Clipboard: an empty heading in a paste

An empty heading (a `#` with no text) turns into an empty paragraph when the caret leaves it. One that a paste brings in has not been left: the caret goes to the end of what was pasted, so the `#` stays. Source and live mode.

## Happy paths

- `one\n\ntwo\n`, caret at the start of `two`, paste `#\n\nx`: the source is `one\n\n#\n\nxtwo\n`, and a letter typed next goes in after `x`.
- `#\n\ntwo\n`, caret at the start of `two`, Ctrl+Shift+Home, Ctrl+X, Ctrl+V: the source is `#\n\ntwo\n` again.

## Undo

- After the first paste and the letter, one Ctrl+Z takes the letter back and a second the whole paste.

## Edge cases

- The pasted `#` clicked, then a click on the block above: it turns into an empty paragraph, as one that was typed does.

## Miss-analysis

- Every row that turned an empty heading into a paragraph typed it or loaded it, and every paste row brought a heading with text, so none left the pasted `#` in the block that had the caret.
