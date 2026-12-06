# Feature: A revealed position shows inside its box

Whatever brings a position into view (a find match, a caret the editor lands, a byte a plugin reveals) shows that position, not just its block. A code line wider than its box scrolls sideways until the position shows, and a block taller than the viewport scrolls down to it.

## Happy paths

- The find bar finds a word near the end of a 300-character code line: the code box scrolls sideways and the active highlight lies inside it, in source and in live mode
  - Miss-analysis: every reveal test aimed at a block that fit its box, so a scroll to the block's top passed for a match the box hid.
- Enter in the find bar steps from a match in a paragraph to that word in the code line: the active highlight lies inside the code box
- The find bar finds a word on line 150 of a 200-line code block: the active highlight lies inside the viewport
- `editor.view.reveal(byte)` at that word's first byte: that character's box lies inside the code box
- `navigateTo` and `setSelection` put the caret at that word: the caret lies inside the code box
  - Miss-analysis: only the arrow keys had the sideways scroll; the caret landings, the find bar and `view.reveal` were never run against a box wider than the screen.
- Undo lands its caret far along a long code line that was scrolled back to its start: the caret lies inside the code box
  - Miss-analysis: the route table had no row for a landing that comes from a commit, the commonest landing there is.
- PageDown from the end of a long code line onto short lines below: the caret lies inside the code box
  - Miss-analysis: the page keys show the caret down only, so nothing ran one from a line scrolled sideways onto a shorter one.
