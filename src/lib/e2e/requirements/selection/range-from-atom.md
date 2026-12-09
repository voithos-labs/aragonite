# Feature: A range from a divider keeps the item it starts in and the container it enters

A divider has no text, so a range that starts on one leaves nothing at its start for the rest of the range to join. The list item the divider stands in stays, emptied, and takes what the key writes. A container the range enters keeps its opening, and the key writes before the text the range left in it. Each row holds the divider whole with a drag, Shift+clicks the end, presses the key and then `x`, in source and live mode.

## Happy paths

- A letter over a divider item and the heading item after it: one item where the two were, holding the letter (`- a`, `- Qx`, `- last`); the list stays one list.
  Miss-analysis: the twin rows started on a paragraph in the item, which keeps its line; no row started on a block with no text there, whose item the range's coverage counted whole.
- Enter over the same items: the emptied item stays and Enter opens the next, so `x` lands in a new item above `last` (`- a`, `- `, `- x`, `- last`), never in `last`.
  Miss-analysis: as above; Enter landed in `last` once the emptied item was gone.
- A letter from a divider into a list item's first paragraph: the item keeps its `- ` marker, and the
  letter goes before the rest (`- Qxrst`, then `- second`).
  Miss-analysis: the core kept only a fenced container's opening, and no row ran a range from a block
  with no text into a list item, a quote, an alert or a footnote definition.
- Delete from a divider into a quote: the quote keeps its `>`, and the caret goes to the rest of its text (`> xrst`).
  Miss-analysis: as above.
