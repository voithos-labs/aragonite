# Feature: A write from a block the tree no longer holds

Typing can turn a block into part of its neighbour, and the browser blurs the removed block as it goes. Whatever that block writes on its way out lands nowhere: the neighbour now at its old place keeps its bytes.

## Edge cases

- `Tags:\n\nNext paragraph here.\n`, End on `Tags:`, Shift+Enter, then `#todo`: `Tags:\\\n#todo\n\nNext paragraph here.\n` with no page error, in source and live mode (regression #844: `Tags:\\\n#todo\n\n\n`, the empty heading `#` became part of the paragraph on `t`, and its blur demote wrote an empty line over `Next paragraph here.`; miss-analysis: every demote-on-blur row blurred the heading with a click, so no row removed the focused heading under its own blur)
- `first\n#\nlast\n`, End on `#`, then `y`: `first\n#y\nlast\n` with no page error, in source and live mode (regression: the same demote addressed a block past the end and threw)
- The same `y` typed into the empty heading inside a blockquote (`> first\n> #\n> last\n`), a list item (`- first\n  #\n  last\n`) and a `:::foo` container: the bytes the typing made, no page error, in source and live mode
- `Before\n%%parrot hi\n\nTail text here\n`, the parrot's shown source edited down to `hi`, then Enter at its end, in source mode: the commit folds `hi` into `Before` and nothing splits (regression: the split went to the block now at the parrot's old place, `Ta` / `il text here`; miss-analysis: every Enter row in a shown source kept its block, so none split after a commit that removed it), and one Ctrl+Z restores the start
- After either first row, Ctrl+Z until the start: every step is a document the user had, and the first press takes back typing
- An empty heading left by a click on the block above, nothing else changed: it still turns into an empty paragraph (the control)
- A table cell's shown formula, `y` typed into it, then a click on the paragraph below: the formula keeps the `y` (the control)
- The same, with Ctrl+Z first: the table is back as it was, and the click leaves every block's bytes alone
