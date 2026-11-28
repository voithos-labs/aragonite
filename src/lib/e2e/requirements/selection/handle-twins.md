# Feature: the handle's old selection and geometry members agree with their twins

The handle carries `getSelection`, `setSelection`, `getRects` and `placeCaretAtPoint` beside `selection`, `select`, `view` and `view.posAt`. One capability gets one member, so each old one goes once a row shows its twin answers the same thing in a browser. The spec reads both through the bridge's `twins` probe at one moment.

## Happy paths

- At each keydown, read by a host's capture listener before the editor handles the key: `getSelection()` mapped to bytes equals `selection`'s anchor and head, through ArrowRight three times, a typed letter, Shift+ArrowLeft and Enter, in a paragraph and in a list item. Miss-analysis: no row read `selection` inside a key handler, and the Svelte component's `selection` caches on announced moves, which the browser reports a task after the key; a key outran it and read the caret one move behind.
- With the caret in a paragraph: `getRects().blockRect` equals `view.boxOf` for the same block, `rangeRects` equals `boxesOf` over the same text, and `caretRect` equals `caretBox`
- Over a word in the middle of a paragraph and at the start of a line: `placeCaretAtPoint` lands the caret on the byte `select(view.posAt(point))` lands it on

## Edge cases

- A range across two lines of one paragraph: `rangeRects` and `boxesOf` give a box per line, the same boxes
- A point past a line's end and a point in the gap between two paragraphs: the two calls land the caret on the same byte
- Over a range from one paragraph into the next: `run('format.toggleStrong')` writes the bytes `runCommand` wrote
- A point over an inline image: `placeCaretAtPoint` and `select(view.posAt(point))` land the caret on the same byte
- A block far below the mounted range: `getRects().scrollTo` and `view.reveal` both answer true and leave it at the same height on screen, and `navigateTo` at an offset lands the caret on the byte `view.reveal` then `select` does
