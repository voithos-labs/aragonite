# Feature: the caret's box at a byte (`view.caretBoxAt`)

`view.caretBoxAt(at)` answers where the local caret would be drawn at a document byte, placing nothing, so a plugin can draw another user's caret there. Each row asks the byte with the caret elsewhere, then puts the caret at that byte and compares the two boxes: the same left edge and line, within a few px. The answers that aren't geometry (a byte outside the document) are unit rows in `test/plugins/read/view.svelte.test.ts`.

## Happy paths

- Mid-word, a line's start and a line's end in a paragraph: a box where the caret sits
- In a heading, and on its `#` marker in source mode: a box where the caret sits
- Inside a fenced code body, and on its opening fence line: a box where the caret sits
- The end of the document: a box at the last text's end

## Edge cases

- A list item's end, a table cell's end, an empty list item: a box where the caret sits, where `boxesOf` of one byte answers none. Miss-analysis: `view` had no caret answer for a byte, and `boxesOf` of one byte was the only question a plugin could ask, so no row asked where a caret goes.
- An empty paragraph made by Enter: a box where the drawn caret sits (the caret's own box reads nothing there). Miss-analysis: the caret measure for a raw offset took no neighbour's box, unlike every measure of a live caret, and no row measured an empty block by offset.
- A hidden marker's byte in live mode (an inline star, a heading's `#`): the box where a caret put at that byte is drawn, past the hidden marker. Miss-analysis: the measure walked to a DOM position the caret writer never places a caret at, and no row asked for one inside a hidden run.
- A byte whose block is windowed out: no box; once `reveal` brings it in, a box where the caret sits
