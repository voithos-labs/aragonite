# Caret: a key writes its caret in its own task and frame

The editor puts the caret back after an edit once its own render is in the DOM, and nothing in between hands the browser a turn. So a key's caret write lands in the same task and the same frame as the key itself, before the browser can paint the old caret or deliver the next key. That has to hold in both of Svelte's modes: the default one, and async mode (build with `SVELTE_ASYNC=1`), where Svelte's own `tick()` waits a frame or a timer. Each row records every `Selection` write from the gesture's first event until three frames later, and fails on one made in a later task or frame, or on a gesture that writes no caret at all.

Miss-analysis: no row counted when a caret write lands, so in async mode Enter, a join and a letter over a range put the caret back a frame late, and a composition over a range never showed its text, with every e2e row green.

## Happy paths

- a letter at a paragraph's end: the caret write lands in the key's task and frame
- Enter in the middle of a paragraph: the split's caret write lands in the key's task and frame
- Backspace at a paragraph's start, joining it to the one above: the same
- a letter over a range from one block's end to the document's end: the removal and the letter's caret writes land in the key's task and frame

## Edge cases

- a composition started over a range across blocks: its text shows, the removal's caret writes land in the composition's first task and frame, and the commit leaves `alpha betaか` (Chromium only: the other engines' IME is fired by hand, its events spread over tasks, and it writes the selection itself)
