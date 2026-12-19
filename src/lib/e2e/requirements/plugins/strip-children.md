# Feature: a container type whose children all stay mounted

A block type laid out as a strip (`layout: 'strip'`) keeps every child mounted, and its box is as
tall as the type says, never its children summed. Driven on `/test/plugins?seed=strip`, whose `:::strip` lays
thirty children (text and pictures) side by side, one at a time, under its title row.

## Happy paths

- Thirty children: every one mounted, no spacer in the strip; sixteen more written in by the host: all mounted, the box's height unchanged
- ArrowDown from the line above: the title row, each child in turn, the line below; ArrowUp walks back the same way
- End then ArrowRight from the line above, repeated: each child in turn, then the line below; Home then ArrowLeft walks back
- Find of a word in child 28, off to the side: the strip scrolls until that child shows
- An edit in child 28 and one in child 3: each undo takes back one, redo puts the first back

## Edge cases

- A picture in a child loading after mount: the box's height and the block below hold still
- `view.caretBoxAt` for a byte in child 28: a box off to the right of the strip, where it is; `view.reveal` of it: true, and the strip shows the child
- Wheeling a 300-paragraph document past it: its box moves exactly as far as the page scrolled, its height the same at every step

## User interactions

- Shift+ArrowDown from the line above to the line below: the copy holds every child's bytes
- A drag from the line above to the line below: the copy holds every child's bytes

## Miss-analysis

- Every plugin container windowed its children against a height table that stacks them, and no
  harness type laid children out sideways, so nothing showed a strip of thirty mounting a third of
  them and walking the arrows out at the eighteenth.
