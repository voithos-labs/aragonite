# Feature: `onPasteImage`, host hook for image-bearing pastes

A host that stores assets of its own (an app importing pasted screenshots) installs
`onPasteImage`. When a paste carries image files, the editor hands each one to the
hook in clipboard order and inserts the markdown the hook returns where the
paste started from: several pictures are one insertion in text, and a block each where
the place takes blocks of its own. Without the hook, an image-bearing paste behaves as it does
anywhere else: the native default is prevented and the clipboard's `text/plain` (if
any) is pasted.

Replacing a **multi-block** selection is its own concern, covered in
`image-paste-cross-block.md`.

**Playwright exception:** a real image cannot be written to the system clipboard from
a spec, because `navigator.clipboard.write` with an image blob is not scriptable under
the test runner. These specs construct a `DataTransfer` carrying a `File` and dispatch a
synthetic `paste` event on the focused block, which enters the editor at the same
`onPaste` handler a real paste does. Caret placement, undo, and every assertion stay
real user actions. The harness installs the hook via `?imagePaste=on` (the prop is
set-once at mount) and swaps its per-image response through `window.__test.imagePaste`.

## Happy paths

- One image pasted into a paragraph with the caret mid-text, hook returns `![[a.png]]`:
  the markdown lands at the caret, splitting the surrounding text at that point.
- The hook receives the file's MIME type and its name as `suggestedName`.
- An image pasted over a selection replaces it, like every other paste route: the
  selection's text is gone and the markdown stands in its place.
- The same insertion works in the other editable areas (a table cell keeps the
  markdown inside that cell, a code block takes it as literal source) and the tree
  still matches a reparse in both.

## Several pictures

- Three pictures pasted at a gap caret: a block each, in clipboard order, and one Ctrl+Z
  takes all three back
- Three pictures pasted on an empty line, or under a block focused whole: a block each
- Three pictures pasted on an empty line the person types into while the first import waits: one
  insertion after the typed text, since the line is no longer empty where they land
- Two pictures pasted mid-paragraph: one insertion, the two side by side
- Two pictures pasted at a caret in a table cell: one insertion, which the cell keeps
- Three pictures pasted at a gap caret, the first import failing: the other two land as a
  block each, and one `error` is reported
- Miss-analysis: the imports were joined with nothing wherever the place was, and no row pasted
  several pictures at a place that takes blocks. No row wrote at the place while the imports ran,
  so reading the place at the paste instead of at the landing stayed green.

## Edge cases

- Hook returns `null` for one of two images: only the other image's markdown lands.
  Pinned by `test/blocks/editable/surface-clipboard.test.ts`.
- Pasted while an inline-source reveal is open: the reveal collapses first, and the
  caret that collapse committed anchors the insertion, because the block reads no caret
  of its own on a widget's element-level edge. Pinned by
  `test/blocks/editable/surface-clipboard.test.ts`; opening a reveal and holding an
  import across it is not reachable as one user gesture at e2e level.
- The place the paste was made at is gone by the time a slow hook resolves (a write
  replaced its bytes, or the document was replaced): nothing is inserted and an `error`
  event is emitted. A block windowed out meanwhile still holds its bytes, so the
  insertion lands there (`held-paste-follows-bytes.md`). Pinned by
  `test/editor-root/paste.test.ts`.

## Pinned below the browser

These run the paste handler without a page:

- Two images in one paste at a caret in text land in clipboard order, as one insertion and one
  undo entry (`test/blocks/editable/surface-clipboard.test.ts`).
- A hook that returns `null` inserts nothing, emits no error and does not fall back to `text/plain`
  (`test/blocks/editable/surface-clipboard.test.ts`).
- A caret moved while a slow hook is still resolving does not redirect the insertion
  (`test/blocks/editable/surface-clipboard.test.ts`).
- A non-image attachment (a `.txt`) leaves the paste on the `text/plain` path, and the hook is not
  called (`test/blocks/editable/surface-clipboard.test.ts`).

## User interactions

- Ctrl+Z after an image paste removes all of that paste's markdown in one step: one
  paste gesture is one undo entry, however many images it carried.
- Typing after the paste continues from the end of the inserted markdown.

## Error cases

- Hook rejects: an `error` event fires with `origin: 'clipboard'`, nothing is inserted
  for that image, and the editor stays editable (typing still commits).
- Hook rejects on the first of two images: the error is emitted and the second
  image's markdown still lands, so one failed import does not abort the paste.

## Without the hook

- No `onPasteImage` installed, clipboard carries an image file and `text/plain`:
  the text is pasted, exactly as it is when no hook exists.
