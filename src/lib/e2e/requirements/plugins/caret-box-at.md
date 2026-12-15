# Feature: the caret's box (`view.caretBox`, `view.caretBoxAt`)

`view.caretBox()` answers where the local caret is drawn, and `view.caretBoxAt(at)` where it would be drawn at a document byte, placing nothing, so a plugin can draw another user's caret there. The `caretBox` rows compare with the drawn caret's bar; each `caretBoxAt` row asks the byte with the caret elsewhere, then puts the caret at that byte and compares the two boxes: the same left edge and line, within a few px. The answers that aren't geometry (a byte outside the document) are unit rows in `test/plugins/read/view.svelte.test.ts`.

## Happy paths

- Mid-word, a line's start and a line's end in a paragraph: a box where the caret sits
- In a heading, and on its `#` marker in source mode: a box where the caret sits
- Inside a fenced code body, and on its opening fence line: a box where the caret sits
- The end of the document: a box at the last text's end

## Edge cases

- A list item's end, a table cell's end, an empty list item: a box where the caret sits, where `boxesOf` of one byte answers none. Miss-analysis: `view` had no caret answer for a byte, and `boxesOf` of one byte was the only question a plugin could ask, so no row asked where a caret goes.
- An empty paragraph made by Enter: `caretBox` sits on the drawn caret's bar, and `caretBoxAt` there where `caretBox` does. Miss-analysis: `caretBox` and the measure for a raw offset each kept their own fallback where the caret has no box, a zero rect and none, and no row asked either in an empty block.
- A caret put at a hidden marker's byte in live mode (an inline star, a heading's `#`, a closing star at the block's end): `caretBox` sits on the drawn caret's bar, past the hidden marker. Miss-analysis: every `caretBox` row put the caret in visible text, so none met the position beside a hidden run where the caret has no box of its own.
- A hidden marker's byte in live mode (an inline star, a heading's `#`, a closing star at the block's end): `caretBoxAt` answers where `caretBox` does once a caret is put at that byte, past the hidden marker. Miss-analysis: the measure walked to a DOM position the caret writer never places a caret at, and no row asked for one inside a hidden run.
- A field the editor draws holds the browser's selection (the find bar in every mode, a fence's language chip and the picker an empty untagged fence opens in preview-block and live, the link card in live, a picture's alt field in source and live): `caretBox` is null, and a box again once a click puts the caret in text. Miss-analysis: the only field row was the host's header, so the editor's own fields answered the field's box through a check written for that one field.
- A slash menu's filter is typed in the text: the caret keeps its box.
- A plugin's textarea in a drawn block holds the caret (the editor's selection reports one there): `caretBox` is null, and a box again once ArrowUp leaves it; a caret in the text above sits on the browser's own caret. Miss-analysis: the field rows were all the editor's own fields, whose focus empties the editor's selection, so none met a field that reports a caret.
- A gap caret between two containers: `caretBox` is null, since the caret sits between blocks.
- An empty fence's line under the `drawn` caret prop, in every mode: the editor draws one caret there and no browser caret, and `caretBox` sits on its bar. Miss-analysis: the drawn caret's rows measured lines with text, so none saw it hand an empty code line back to the browser's caret.
- A caret on a line holding only its line break (a fence typed after a paragraph, an empty fence reached by ArrowDown, an empty line between two code lines, an empty last code line, an empty line between two hard breaks), in every mode: `caretBox` and `caretBoxAt` at its byte answer where the next letter typed there lands. Miss-analysis: the code rows measured a line with text, and the empty-paragraph rows a block whose empty line is a `<br>`, so none met a caret before a lone `\n`, which Chromium measures as nothing.
- A byte whose block is windowed out: no box; once `reveal` brings it in, a box where the caret sits
