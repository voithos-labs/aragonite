# Feature: a block type's key over a selection

A plugin value's block type binds a key to a command in its `chords`. Over a selection the command
runs one of two ways, picked by its `overRange`: on each selected block of the type, the selection
kept (the default), or after the selection's removal, where text typed over it would land. The pins
harness (`/test/plugins?seed=pins`) has `@@ ` pins binding Mod+Shift+K per block, Mod+Shift+Enter
and Enter after the removal, `%% ` notes binding Enter per block, `&& ` shut pins whose Enter, Shift+Enter and
Mod+B have a `when` that refuses, and `~~ ` plain pins binding nothing. Each command rewrites its
block's marker, so the bytes show where it ran. Selections are made with real keys. The
mixed rows (two types, two ways, one key) and `claims` are held by
`placed-chord-over-range.svelte.test.ts`.

Miss-analysis: the per-block rows ran the command through `editor.run`, and the one type with a
key was a container, so no row pressed a one-line type's key that landed in another block, where
it ran nothing. The after-removal rows existed only for `registerBlockCommand`.

## Happy paths

- Mod+Shift+K over a selection made from a paragraph up into the pin above marks the pin, keeps
  the selection, and one undo puts it back
- The same over one Shift+clicked from a paragraph into the pin below, and over one made from the
  last paragraph up past a pin, covering it whole
- Mod+Shift+K over the whole document marks both pins; one undo puts both back
- Mod+Shift+Enter from inside a pin into the paragraph removes the selection, then marks the pin
  where a typed letter would land, once; one undo puts it all back
- Enter, bound after the removal, does the same with its own mark

## Edge cases

- Mod+Shift+Enter over a selection inside one pin removes it as a typed letter would, then marks
  the pin
- Enter over two dividers held whole under a pin opens a line where they stood and marks nothing
- Enter from inside a shut pin into the paragraph, its command refused, removes the selection and
  breaks the line as Enter does in a plain pin, and marks nothing (miss-analysis: no row had a
  `when` refuse in a browser, so a refused key doing nothing at all passed)
- Enter, Shift+Enter and Mod+B in a shut pin, at a caret and over a mouse's range inside it, each
  leave the bytes and caret the same key leaves in a plain pin (miss-analysis: the refused-key rows
  covered only a range across blocks, so a refused Enter at a caret, swallowed, passed). Tab has no
  row: an install refuses a block type binding the page's focus key.
- A note's Enter over a word a finger's double tap holds marks the note and removes nothing, as
  over a mouse's word (miss-analysis: an editor-held range inside one block came only from a
  finger, and no row pressed a block type's key over one). Chromium only: desktop WebKit sends two
  taps as two single clicks, and the row first went red there because it skipped only where touch
  is missing
- A note's Enter, bound per block, from inside the note into the paragraph marks the note,
  removes nothing and keeps the selection (the browser's own line break never runs)
- Enter from a paragraph into a note breaks the line at the paragraph and leaves the note's
  Enter unrun
- `insertParagraph` and `insertLineBreak` with no key, from inside a note into the paragraph,
  leave the bytes, the selection and the undo depth Enter and Shift+Enter leave: the note marked,
  nothing removed (miss-analysis: the keyless rows held refused commands only, so a break with no
  key that removed the selection before running an admitted per-block command passed)
- `insertParagraph` with no key over a finger's word in a note marks the note as Enter does
  (Chromium only, as the row above)

## Error cases

- none: this spec must trigger no invariants
