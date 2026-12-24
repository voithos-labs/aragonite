# Feature: a plugin hands pictures to the host's import at a slot

`editor.importImages(files, { into, slot })` hands files to the host's `onPasteImage` and lands
what it answers as children of `into`, at `slot` (an index into `into.children`, the title row
left out). Driven on `/test/plugins?seed=strip&imagePaste=on`: a `:::strip T` box of two pictures,
A and B, between `before` and `after`. The harness holds the first import until the spec releases
it, and the strip draws a `+` that picks files and lands them after the last child.

## Happy paths

- G5-1, one picture between A and B: it lands between them, and `slot()` reads 1 while it waits
- G5-2, two pictures: a child each, in order, as one undo step; one Ctrl+Z takes both back
- G5-3, slot 0: right after the title row
- G5-4, the slot after B: it lands last, and the blank line over `:::` stays
- After it settles, `slot()` reads null and `settled` lists the file as landed
- A landing is heard as exactly one `edit`

## Edge cases

- G5-5, `X` typed at `before`'s end meanwhile: the slot stays 1 and the picture lands between A and B
- G5-6, A deleted meanwhile: the slot reads 0 and the picture lands before B
- G5-7, a picture Z written at B's first byte meanwhile: Z goes in front, the slot reads 2
- G5-8, Z written right after A's end meanwhile: the same, Z then the picture
- G5-9, the title rewritten meanwhile: slot 0 still lands right after the title row
- G5-10, B deleted meanwhile, the slot after it: the slot reads 1 and the picture lands after A,
  whether the blank line over B or the one under it went with it
- G5-11, the whole box deleted meanwhile: `slot()` reads null, nothing lands, `error` says the
  picture had nowhere to land, and `settled` lists it as failed
- A picture the host declines, and a file that isn't a picture, are declined: nothing lands and
  nothing is reported, while the other picture lands

## User interactions

- C-1, the caret in `after` when a call lands: it stays there
- C-2, the strip's own `+` pressed and a picture picked: focus stays where the press left it, on the
  `+` (in Safari, which focuses no clicked button, on the editor around it), and nothing takes a
  caret
- C-3, a button in the host page pressed: focus stays where the press left it, on that button (in
  Safari, on the page)
- C-4, a click back in `after` while it waits: the caret stays in `after`
- C-5, `Z` typed in `after` while it waits: the caret stays after `Z`

## Error cases

- A hook that throws: nothing lands, `error` (`origin: 'clipboard'`) carries the hook's own error
  object, and `settled` lists the file as failed
- No hook installed: `canImportImages` is false, the hook is never called, nothing lands, and the
  file is declined

## Miss-analysis

- The probe drove the landing with the caret rule left out, so no row pressed a button: through the
  real route, a landing at a place the plugin named pulled the caret and focus off the `+` (C-2) and
  off a host button (C-3).
- The probe deleted the last child from the block before it, so no row took the end slot's one
  neighbour away with the blank line under it, which left the slot nothing to hold on to.
