# Feature: a picture dropped on a box that takes children lands at the slot under it

A picture dragged from the desktop over a box whose type has `takesChildren` lands as a child at
the slot under the pointer, and the box's drawing hears that slot as `ctx.drag` to draw its cue.
Driven on `/test/plugins?seed=strip&imagePaste=on` with Chromium's own drag (CDP), so `files` reads
empty until the drop. The strip lays its children side by side and marks the slot it hears on its
box.

## Happy paths

- B1 to B5: over a child's left half, the slot before it; over its right half, the slot after it,
  with the strip scrolled to the second or the last child too
- B6: in a 40 px gap between two children, the slot between them
- B7: on the title row, even past the first child's middle: the first slot
- B8: on an empty strip's frame: the first slot, a blank line off both of the box's lines
- B9: one child, its right half: the slot after it, read along the strip's sideways layout
- C8-1: on the title line of a one-line empty box: the first slot, never in the title text
- A stacked box: the slot is read top to bottom, so a child's upper half is the slot before it
  however far right the point is
- While over the box the editor draws no drop caret, and the box hears the slot

## Edge cases

- C8-3 and C8-4: just below a full or a one-line box, the editor's drop caret stands in the
  paragraph below, and the picture lands there, as before
- The drag moves off the box, leaves the editor, is cancelled, or ends: the box hears null
- A drag across one box redraws nothing outside it: another strip's drawing isn't updated, and no
  element of it or of the paragraph between changes

## Error cases

- No import hook: no slot is heard and the editor doesn't take the drag
- Reading mode: no slot, not taken
- A picture a plugin drags from inside the editor: no slot
- Text, where the drag lists no items: no slot, and it lands in the line as any text drop does
- A PDF, where the drag lists its items (Chromium): no slot, not taken
- A PDF, where the drag lists no items until the drop (WebKit): the slot shows, and the drop lands
  nothing and hands nothing to the hook

## Miss-analysis

- A file drop only ever landed at the caret a click there would place, so no row dropped one on a
  box laid out sideways, or on a box's title line, where that caret sits in the title text.
