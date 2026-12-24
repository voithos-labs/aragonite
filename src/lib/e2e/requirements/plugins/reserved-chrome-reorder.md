# Feature: Opaque containers move whole, never their children

An opaque plugin container, an admonition, a `<details>` or a callout, is not a parent whose
children can be reordered. A drag finds nothing to move inside it, so neither the reserved title row
(a title or a summary) nor the body rows render a drag handle. Alt+Arrow anywhere in its body moves
the whole container among its siblings, since the body's blocks can't trade places with each other
(ruled for #359: a container moves whole from its body). These checks read
behavior: the tree, the source and the number of handles read by path through `window.__test`, not
visuals. A type that says `reorders: true` leaves this page for `container-reorders.md`.

## Bug 2: no dead drag affordance

- the admonition's title row (`[c, 0]`): no `.block-drag-handle`
- the admonition's body rows (`[c, 1]`, `[c, 2]`): no `.block-drag-handle`
- the `<details>` summary row (`[c, 0]`): no `.block-drag-handle`
- the admonition's own host (`[c]`): no handle either, since a note reads as prose
- the `<details>` host (`[c]`): keeps its handle, since it is a real unit at the top level

## Bug 1, reversed: a key in the body moves the box

- Alt+ArrowUp in either body paragraph of an admonition between `TOP` and `TAIL`: the whole box
  moves above `TOP`, its children unchanged; two Alt+ArrowDown take it below `TAIL`
- after those moves the next typed character lands where the caret was in the body's text
- Alt+ArrowDown at the end of an admonition's title row, or a `<details>` summary, moves the box
  whole below `TAIL`, and the next character typed lands at the title's end
- an Alt+Arrow that does nothing (Alt+ArrowUp with the box first in the document) pushes no undo
  entry: after typing a character and then the declined Alt+Arrow, one Ctrl+Z takes back the typed
  character rather than a reorder that never happened

## Regression: the container itself still reorders

- dragging the `<details>` block's own handle down past a sibling moves it at document level, and
  the root's block count is unchanged, so nothing is dropped or duplicated

## User interactions

- a real pointer hover and drag on the container's own handle, and real keyboard Alt+Arrow, typing
  and Ctrl+Z; the assertions read the source, the tree and the number of handles by path, never the
  shape of the DOM text
