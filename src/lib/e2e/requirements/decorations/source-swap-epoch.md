# Feature: decorations survive a whole-document `source` swap

A consumer that reads `doc.text`, transforms the Markdown and writes the result
back through the `source` prop replaces the whole document. That is a document
change like any other, so every plugin's paint must be asked about the new document's
blocks. Otherwise a paint keeps serving the previous document's marks, and the occurrence
marks paint into blocks that no longer hold the word.

Scenarios run on `/test/plugins?seed=hloccur-memo` with highlight-occurrences
active, driving the swap through `window.__test.setSource`, the real prop write a
consumer performs. A probe paint listed through `window.__test.docPaint` counts each ask,
so "the swap asked the paint again" is a count, not a timing guess.

## Happy paths

- swap to a document whose matching word lives in a different block, then click
  into that word: every mark paints in the new document's blocks, none in the block
  the old document had them in
- the swap asks a plugin's paint about the new document's blocks, so a paint reads the new
  document rather than the old one

## Edge cases

- swap to a shorter document (one block) holding a word the previous document never
  had, and click into it: every occurrence paints, whereas an index that was not
  rebuilt has no entry for the word and paints nothing
- two swaps in a row: the marks come from the newest document, not the intermediate
  one (a signal that fires only on the first swap would show the intermediate)
- marks clear on the swap itself, before any new caret is placed (the reset drops
  the selection, so the source has no anchor)
