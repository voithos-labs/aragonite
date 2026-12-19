# Feature: a container type whose children reorder

A container type that says `reorders: true` lets its body children trade places by Alt+Arrow and by
their grips, and its title row never moves: Alt+Arrow on the title row, on the first child going
up or on the last going down moves the box whole. Driven on `/test/plugins?seed=strip`, whose
`:::strip` declares it and lays its children side by side. Types that leave it out keep
`reserved-chrome-reorder.md`.

## Happy paths

- Pictures in the strip: a grip on each, none on the title row
- Alt+ArrowUp in the second child: it trades places with the first; one Ctrl+Z puts them back
- A grip dragged sideways to the right half of the third child, in a strip showing three: it lands
  after the third child, the drop line drawn down the gap

## Edge cases

- Alt+ArrowUp in the first child: the box moves above the line before it, its children unchanged
- Alt+ArrowDown on the title row: the box moves below the line after it
- A grip dropped on its own child: nothing moves

## Error cases

- Alt+ArrowUp in the first child of a box first in the document does nothing and pushes no undo
  entry: after typing a character and the declined Alt+ArrowUp, one Ctrl+Z takes back the character

## Miss-analysis

- A `:::` box's children never reordered, so no row asked what its title row trades with: with the
  field alone, Alt+ArrowUp on the first child threw it above the opener, and a strip's grip drag read
  only the pointer's height, so every drop landed at an end.
