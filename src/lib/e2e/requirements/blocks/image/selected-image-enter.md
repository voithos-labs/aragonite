# Feature: Enter with a picture selected

A picture selected whole has no caret of its own, so Enter and Shift+Enter do what they do with the
caret just past the picture. Both run in source and live mode.

## Happy paths

- A picture on a line of its own, Enter, then a letter: the letter is on a new line below the
  picture, with a paragraph below it, a details block below it, or nothing below it
- It's the same however the picture was selected: a click, or an arrow from the block above or below
- One undo takes the line back

## Edge cases

- Shift+Enter: the line breaks right after the picture, in the same paragraph
- A picture in the middle of a line: Enter splits the paragraph after it
- A picture in a list item: Enter opens the next item
- Mod+Enter in a to-do ticks its box and leaves the picture selected
- Reading mode: Enter writes nothing

## Miss-analysis

- Enter over a selected picture was pinned as a key to swallow, so no row asked where a line comes
  from, and the letter typed after it replaced the picture.
