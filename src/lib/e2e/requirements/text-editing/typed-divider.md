# Feature: typing a divider moves on to the line below

Finishing `---`, `***` or `___` on a line of its own forms the divider and puts the caret in an
empty paragraph below it, instead of focusing the divider as a whole block.

## Happy paths

- Alone, between two paragraphs, in a quote and in a list item: the next characters typed land in
  the paragraph below the divider
- The divider isn't highlighted once it forms

## Edge cases

- As the text of a to-do, `---` is text, so it stays on the line and typing goes on after it
