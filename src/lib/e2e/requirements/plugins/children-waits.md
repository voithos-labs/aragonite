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
- The strip's `+`: listed after the last child, and the ticket `importImages` answered is the
  one listed
- A picture dropped on A's right half: listed at slot 1, the slot under the pointer

## Edge cases

- A picture the host writes at A's first byte while a paste at A's end waits: the listed slot
  reads 2, and the paste lands after A
- Ctrl+V in `before`, outside any box: no box lists it, and it lands in `before`

## Miss-analysis

- A paste's import was the editor's to hold and handed no box anything, so a box could draw the
  wait of its own `+` and drop and nothing for a paste; every row read only the bytes after.
