# Feature: an element held at a byte, and a host's own measure (`view.pin`, `view.track`)

A pin is another person's caret: it stands where the caret would at its byte and is as tall. `track` hands a host the moments to read boxes again, for what it lays out itself. How both follow a scroll, a font, a header, a picture and windowing is `decorations/placed-over-text.md`; which byte a pin stands at after each write is the unit rows of `test/plugins/read/pin.svelte.test.ts`.

## Happy paths

- Two editors kept in step, a pin in one at a word: text typed before the word in either editor moves the pin along with it, to the pixel
- A paragraph becomes a heading: a pin in it grows as tall as the heading's caret
- Two notes in the page's own column, on two ranges of one paragraph, in an editor the page scrolls: the first is level with its line, the second stacks under it, and both go down as a picture above them loads

## Edge cases

- Where a real caret was clicked or walked to (a table cell, a code block, an empty list item, beside a picture, the end of a line), a pin at the same byte has the caret's own box
- A block with no text (a divider): the pin stands at the block's top left and is as tall as the block
- Source, live, reading and back: the pin stays at the caret box of its byte in each
- A measure whose write changes the editor's own height settles, and the browser reports no size-observer loop
