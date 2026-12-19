# Feature: a remote write

A host keeps two editors in step: each `edit` one editor hears goes into the other through `applyChanges`, and the write that comes back is dropped by its `origin`. A third person's writes arrive through the same call. The page is `/test/collab`.

## Happy paths

- typing, Enter and a paste in one editor: the other editor holds the same text
- an undo in one editor: the other editor holds the text from before the edit again

## Edge cases

- the host hands over the whole block for one inserted letter, before the other author's caret: the caret keeps its place in the text, so the next letter typed lands where it was going to
- the receiving editor is in reading mode: it takes the writes all the same
- the caret goes Down from the middle of a long line onto a short one, a write lands in another block, and Down again: the caret comes back to the column it started in, as it does with no write
- a write lands in the block holding the caret while the reader has scrolled far from it: the view stays where they scrolled it
