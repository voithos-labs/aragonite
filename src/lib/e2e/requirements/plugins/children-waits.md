# Feature: a box sees the pictures waiting to land in it

A container's drawing reads `ctx.imports`: every picture import waiting on the host to land as
children of the box, with its files and its `slot()`, whatever started it. Driven on
`/test/plugins?seed=strip&imagePaste=on`: a `:::strip T` box of two pictures, A and B, between
`before` and `after`. The strip writes each waiting import as `slot:files` on its box, and the
harness holds the first import until the spec releases it.

## Happy paths

- Ctrl+V at A's end: listed at slot 1 while it waits, then gone once it lands after A
- At A's start: slot 0, and it lands before A
- At the title's end: slot 0, and it lands first
- Over a selected picture: slot 0, A's own slot, and it takes A's place
- Over a range from inside the first child into the second: slot 0, where the range starts
- On a divider focused whole: the slot after the divider, where it lands
- At a gap caret between two code blocks: slot 1, and it lands between them
- The strip's `+`: listed after the last child, and the ticket `importImages` answered is the
  one listed
- A picture dropped on A's right half: listed at slot 1, the slot under the pointer

## Edge cases

- While a paste at A's end waits, the listed slot follows the document, and the paste lands after A:
  the host writes a picture at A's first byte (slot 2), a peer writes a paragraph above the box or
  takes slide B out (slot 1), an undo takes back an empty slide above A (slot 2, then 1)
- Two pictures pasted at one caret, the second before the first landed, at A's end, A's start, the
  last slide's end, the title's end and an empty slide, whichever answers first: both land, in the
  order they answered, the one still waiting listed a slot on once the first is in. With nothing
  done meanwhile, the caret at A's end ends after the last one
- Over text selected in the title row: no box lists it, since it lands in the title's text
- Ctrl+V in `before`, outside any box: no box lists it, and it lands in `before`

## Error cases

- The box undone away while the picture waits, then redone: it lists nothing, no byte changes, and
  `error` says the picture had nowhere to land
- The same document loaded again meanwhile: the same

## Miss-analysis

- A paste's import was the editor's to hold and handed no box anything, so a box could draw the
  wait of its own `+` and drop and nothing for a paste; every row read only the bytes after.
- The second of two pictures pasted at one caret was refused once the first landed there: a paste
  told the places held beside it only which bytes differ, so every spot its text could have gone
  counted as rewritten. The harness could hold one import at a time, so no row had two waiting.
- A picture pasted over text in the title row was listed at slot 0 and landed in the title; the
  rows over a selection all began in a child.
