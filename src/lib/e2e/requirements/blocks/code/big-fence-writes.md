# Feature: what a key writes to a big fence

A key in a highlighted fence rewrites the runs of lines near the edit and the view, not the whole body. Counted in nodes added under the fence's element, from the key through the exact colours landing as its burst ends.

## Happy paths

- a letter at the end of the last line: no more nodes at 10,000 lines than at 500
- a letter at the start of line 1: no more nodes at 10,000 lines than at 500
- Enter inside line 1: no more nodes at 10,000 lines than at 500
- Backspace joining line 2 to line 1: no more nodes at 10,000 lines than at 500
