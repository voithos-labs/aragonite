# Feature: Tab and Shift+Tab over a selection

Over a selection that spans blocks, Tab and Shift+Tab are indentation keys, and so is any key a
consumer binds to an indent command. Every list item the selection reaches into nests one level
(Tab) or lifts one level (Shift+Tab), the code lines it covers indent or dedent, and prose and
tables stay exactly as they are. Nothing is ever deleted. The selection stays put afterwards, so
you can keep pressing, and each press is one undo entry.

An item that can't move stays where it is while the rest still move: the first item of a list has
nothing above it to nest under, and a top-level item has nowhere to lift to (it doesn't turn into a
paragraph). An item whose parent moved went along with it, so it doesn't move a second time.
Tab over prose or a table is pinned in `clipboard/cross-block-destructive-keys.md`, next to the
keys that do delete.

## Happy paths

- Shift+Tab over a line and the top-level list right below it (drawn from the end of the last item
  up to the start of the line) leaves the document alone and keeps the selection
  - Miss-analysis: Tab was a "delete the range, then press the key" command, and every test of it
    drew prose or a table, so nothing ever pressed Shift+Tab over list items and watched the
    section vanish
- Tab over two sibling items nests both under the item above them, and one Ctrl+Z puts both back
- Tab over the first two items of a loose list's run (`- a` / blank / `- b` / `- c`) nests both
  under `a`, the blank line staying above them, and the selection stays over them for the next
  press: Shift+Tab then gives back the bytes it had, the selection still there
  - Miss-analysis: every range Tab drew items of one tight list, so none saw a nest take a run
    away and leave the range reading top-level blocks that had moved
- the selection is still there after Tab, so a second Tab nests the last item one level deeper
- Shift+Tab over two items inside a nested list lifts each of them once, not the item holding the
  caret twice
  - Miss-analysis: the list item's own Tab handler ran on the same key as the selection's, so a
    selection inside a nested list moved only the item holding the caret

## Edge cases

- with the list indent rebound to Ctrl+] (the `keybindings` prop), Ctrl+] over two sibling items
  nests both, exactly like Tab, and the selection stays
  - Miss-analysis: every test here pressed the literal Tab, while each block reads a key by its
    binding, so nothing saw a rebound key move only the item holding the caret

- Tab over a selection from the middle of a code block down into the paragraph below adds a tab to
  each code line the selection covers, and the paragraph is left alone
