# Block: List, Shift+Tab (unindent / promote)

How Shift+Tab promotes a nested list item to the parent list level, including marker-style rewriting and renumbering.

## Shift+Tab (unindent / promote)

What the lifted item carries, and the marker and number it ends with, are pinned in `src/lib/test/blocks/list/lift-keeps-order.test.ts`. The browser rows keep the caret and the emptied-parent cases.

- Shift+Tab on a nested item promotes it to the parent list level
- Shift+Tab on a top-level item does nothing
- The promoted item is inserted after the parent item in the parent list
- The items after it in its sublist come along as its own children, after any it already had,
  so nothing reads in a new place: `- alpha` / `  - beta` / `  - gamma`, Shift+Tab on `beta`,
  gives `- alpha` / `- beta` / `  - gamma`
  - Miss-analysis: every promote fixture lifted the last item of its sublist or checked the lifted
    line with a regex, so nothing read the order of the items after it, which ended up above it.
- Backspace at the start of `beta` lifts it the same way, and so does Enter in an empty nested
  item, which carries the items below it
- In live mode, Shift+Tab on `beta` in a loose nested list (a blank line between the items) keeps
  the order too: `gamma` comes along, even though the parser gives each loose item a sublist of
  its own, so it sits after `beta`'s sublist rather than in it
  - Miss-analysis: every lift fixture was a tight list, where the later items share the lifted
    item's sublist, so no test lifted an item whose later sibling lived in a sublist of its own.
- If the nested list becomes empty after promotion, it is removed, and so is the parent item if
  that list was all it held (`- - a`, Shift+Tab on `a`, gives `- a`, the caret at its start)
  - Miss-analysis: every promote fixture gave the parent item a line of text above its sublist,
    so no test saw the item the removal left with nothing in it.
- Focus follows the item through the container mutation, whether the nested list survives with siblings or is removed outright: typing straight after Shift+Tab lands at the start of the promoted item, never at the position it held before the move
  - Miss-analysis: the several-items row checked the typed line with a regex that also matched it
    still nested, so a Shift+Tab that did nothing passed.

### Ordered list numbering and marker style on Shift+Tab

- The items left in the nested list are the ones above the promoted item, so they keep their
  numbers. The items that come along continue the promoted item's own sublist, or start a new one
  at 1 that counts the way the nested list did (`1. 1.` from a list of `1.`s). The unit property
  `src/lib/test/editor-actions/ordered-renumber.property.test.ts` holds this
- The parent list renumbers from the promoted item on, by 0 when its first two numbers match and by
  1 otherwise, so the promoted item slots into the sequence
- In a loose parent list (a blank line between its items), the runs after it count on too:
  `1. top` / blank / `   1. i0` / blank / `2. end` / blank / `3. last`, Shift+Tab on `i0`, gives
  `1. top` / blank / `2. i0` / blank / `3. end` / blank / `4. last`
  - Miss-analysis: every ordered lift fixture was a tight list, one list node, so a renumber that
    stopped at its own node's end left no later run behind to see.
- A blank line above the lifted item stays where it is, so the item starts a run of the loose list
  and the items after its parent follow it: Shift+Tab undoes Tab byte for byte. `- a` / blank /
  `- b` / `- c`, Tab on `b`, then Shift+Tab, gives `- a` / blank / `- b` / `- c` again. Every
  shape is pinned in `src/lib/test/blocks/list/tab-across-runs.test.ts`. An empty item is the
  exception: the blank line above it only kept it a list under the text above, so it goes, and
  Enter, Tab, Shift+Tab on `- alpha` gives `- alpha` / `- ` back. So is an item with a blank line
  between it and the empty item above: Tab has to drop that line, so `- ` / blank / `- x`, Tab, then
  Shift+Tab on `x`, gives `- ` / `- x`. Undo brings the line back. Its shapes are pinned in
  `src/lib/test/blocks/list/empty-item-moves.test.ts`
  - Miss-analysis: every lift fixture had its sublist flush under the parent's text, so none saw
    the blank line above it dropped and the loose list turned tight.
- An empty parent's own line is no blank line above its sublist: `- ` / `  - x` / `- b`, Shift+Tab
  on `x`, gives `- ` / `- x` / `- b`, and typing goes on in `x`. Every shape is pinned in
  `src/lib/test/blocks/list/empty-item-moves.test.ts`
  - Miss-analysis: no lift fixture had an empty parent, and the one generator that draws empty items
    left out any that held a sublist, so the blank lines the lift put under it went unseen.
- An item indented four spaces or a tab lifts to the indent of the items it joins, and what it holds
  moves with it: `- a` / `    - x` / `- b`, Shift+Tab on `x`, gives `- a` / `- x` / `- b`, and typing
  goes on in `x`. Every route and shape is pinned in `src/lib/test/blocks/list/join-indent.test.ts`
  - Miss-analysis: every Shift+Tab fixture indented its sublist to the parent's text column, so no
    lifted item ever kept spaces of its own, and a reload nested it again.
- When the nested and parent lists are different types (ordered ↔ unordered), the promoted item's marker is rewritten to match the parent list's style before renumbering. The destination marker suffix (`. ` / `) ` for ordered, `- ` / `*` / `+` for unordered) is copied from an existing sibling in the parent list
- Regression: ArrowUp immediately after Shift+Tab must move the caret into the previous outer item (out-of-date references to the outer list after a promote could leave ArrowUp doing nothing)
