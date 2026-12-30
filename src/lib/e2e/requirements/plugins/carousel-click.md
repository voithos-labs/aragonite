# Feature: a click in a carousel's slide selects its picture

A slide of one picture is that picture, so a plain click or tap anywhere in it selects the picture,
as a click on the picture does. So does a click in the editor's margin level with it, which used to
put a caret in the slide. Driven on `/test/plugins?seed=carousel` in live mode.

## User interactions

- A click left, right, above or below the picture, or in the margin beside the panel, in a tall and a short frame: the picture is selected with its tools on it, no caret shows, and Backspace takes the slide
- The same click, then Enter: a blank slide after the picture
- Two and three clicks there: the picture is selected, and its source is never a text range
- A tap left, right, above or below: the picture is selected
- A linked picture: the same as any other

## Edge cases

- With another picture being cropped, or this one: the crop ends with nothing written, and the slide's picture is selected
- Escape after such a click: a caret beside the picture, so a letter goes there
- A slide with text, two pictures or nothing in it: a caret, as before
- Source mode, and a picture in a paragraph outside a carousel: a caret
- Reading mode: nothing is selected
- Shift+click left or right of the picture: a range from the caret to that side. In Firefox a click on
  the left reaches past the picture too
- A drag from the grey out of the carousel, the picture selected first or not: a range
- A drag that stays in the grey: the picture isn't selected
- The caption, a dot and an arrow select no picture, and the `+` leaves a caret beside one alone

## Miss-analysis

- The caret rows clicked the picture itself or used a key, and a click beside one was only written down for an image in a paragraph of its own, so the caret it left in a slide was nobody's row
