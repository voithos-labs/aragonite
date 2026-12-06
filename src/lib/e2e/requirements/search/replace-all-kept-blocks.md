# Feature: Replace All shows its bytes in the blocks it keeps

Replace All inside a container rewrites every child that holds a match, and each rewritten child keeps its place and its component. A kept component must show the new bytes, as a fresh load of the same document does, and undo and redo must bring back what each state showed.

## Happy paths

- Math blocks inside two list items, the match in each item's text and its formula: after Replace All every block reads as a fresh load of the result; undo shows the original blocks, redo the replaced ones
  - Miss-analysis: every Replace All row checked bytes, ids or the view's scroll, and none compared a kept child's render with a fresh load.
- Two admonitions inside a quote: the same
- Spelling marks in a nested list, the replacement misspelled: the marks go from 3 to 6, back to 3 on undo and to 6 on redo, and every block reads as a fresh load
