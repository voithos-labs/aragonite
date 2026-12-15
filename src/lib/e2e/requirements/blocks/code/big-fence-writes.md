# Feature: what a key writes to a big fence

A key in a highlighted fence rewrites the runs of lines near the edit and the view, not the whole body. Counted in nodes added under the fence's element, from the key through the exact colours landing as its burst ends. Either size may colour the key exactly or draw moved colours and land them later, so the counts may differ by a few runs, never by the body.

## Happy paths

- a letter at the end of the last line: no more nodes at 10,000 lines than at 500, give or take four runs
- a letter at the start of line 1: no more nodes at 10,000 lines than at 500, give or take four runs
- Enter inside line 1: no more nodes at 10,000 lines than at 500, give or take four runs
- Backspace joining line 2 to line 1: no more nodes at 10,000 lines than at 500, give or take four runs
