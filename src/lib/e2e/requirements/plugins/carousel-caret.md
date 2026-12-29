# Feature: a caret landing on a carousel's picture

A slide that is only a picture is one object, so a caret the editor or a host puts there selects the
picture, with its picture UI. A click there has its own file (`carousel-click.md`). A caret beside the
picture comes from Escape. Driven on `/test/plugins?seed=carousel` in live mode.

## Happy paths

- A dot pressed with the caret in the carousel: the picture it steps to is selected
- The next arrow pressed with the caret in a text slide: the same
- A host selecting the first byte of a picture's slide, or its last: that picture is selected
- An undo that lands on a slide's picture: that picture is selected
- A peer's write in the carousel's title with a picture selected: it stays selected

## Edge cases

- A dot to a slide holding text, or a picture with text beside it: a caret in the text, no picture UI
- A picture typed by hand (`![a](b)`): the caret stays after it, so the next letter doesn't replace it
- Outside a carousel, a host selecting a picture's first byte puts a caret there, as before
- A peer's write in the title with the caret beside a picture (after Escape): it stays a caret, so the next letter goes beside the picture
- A peer taking the selected slide away: a caret, so the next letter doesn't replace the picture after it
- In source mode, a host selecting a slide's first byte puts a caret there

## User interactions

- Escape from a selected picture leaves a caret beside it, and a letter typed there goes in the slide's text

## Miss-analysis

- No row had a peer write while a caret or a selection stood on a slide, so its landing selected a picture under someone typing
- The step rows read the caret's block and never whether the picture was selected, so a caret at a picture's foot passed
