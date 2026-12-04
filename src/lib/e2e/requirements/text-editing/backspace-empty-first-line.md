# Text editing: Backspace in an empty first line removes it

Backspace in an empty paragraph with nothing above it removes the paragraph, and the caret goes
where Delete would put it (`docs/design/structural-edits.md` § Structural operations). The
document's only block stays. Every row runs in live and source mode, by the key, by a soft keyboard's `beforeinput` alone
and after Android's keyless keydown. Each checks the bytes, the caret, the next letter, that one
undo puts the line and the caret back, and that redo takes them again.

## Happy paths

- an empty line above a paragraph: the line goes, the caret at the paragraph's start
- an empty line above a heading: the line goes, the caret past the `#` in both modes
- an empty line above a list or a task list: the caret at the first item's text
- an empty line above a table: the caret in the first header cell
- an empty line above a code block: the caret at the start of its body
- an empty line above a quote: the caret at the quote's text
- a CRLF document, above a paragraph and above a heading: the CRLF pair goes whole

## Edge cases

- two empty lines above a paragraph: only the first goes
- a line of spaces or a tab above a paragraph: the line goes, spaces and all, so four spaces never
  indent the paragraph into code. Miss-analysis: every row's empty line held no byte, so joining
  the line into the paragraph below and removing it looked the same.
- an empty line above a divider: the line goes and the divider is focused whole, as Delete there
  focuses it
- an empty first line above 400 paragraphs, most windowed out: the line goes, undo brings it back,
  redo takes it again, and the next letter lands at the first paragraph's start. Miss-analysis:
  every row was a few lines long, and none pressed redo.

## Error cases

- the document's only block, empty: nothing changes
- a first paragraph with text: nothing changes
