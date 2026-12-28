# Feature: a caret landing on a carousel's picture

A slide that is only a picture is one object, so a caret the editor or a host puts there selects the
picture, with its picture UI. Driven on `/test/plugins?seed=carousel` in live mode.

## Happy paths

- A dot pressed with the caret in the carousel: the picture it steps to is selected
- The next arrow pressed with the caret in a text slide: the same
- A host selecting the first byte of a picture's slide, or its last: that picture is selected
- An undo that lands on a slide's picture: that picture is selected

## Edge cases

- A dot to a slide holding text, or a picture with text beside it: a caret in the text, no picture UI
- A picture typed by hand (`![a](b)`): the caret stays after it, so the next letter doesn't replace it
- Outside a carousel, a host selecting a picture's first byte puts a caret there, as before
- In source mode, a host selecting a slide's first byte puts a caret there

## User interactions

- Escape from a selected picture leaves a caret beside it, and a letter typed there goes in the slide's text

## Miss-analysis

- The step rows read the caret's block and never whether the picture was selected, so a caret at a picture's foot passed
