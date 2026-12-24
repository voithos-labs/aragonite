# Feature: seeing the other person (`view.pin` and a plugin's paint)

Two people sit side by side on `/test/collab?people=on`, Ines in editor A and Theo in editor B. Each sees the other through a plugin written from the published entries alone (`presence-plugin.ts`): a thin caret in the person's color, their name on it, and a tint over what they select.

## Happy paths

- The page opens with both people already in it: each caret at its place with its name for a moment, and Theo's few selected words tinted
- Theo types a word: his caret in Ines's editor stands after it, exactly where a caret there would, and his own editor draws no second caret for him
- Theo selects across two list items: in Ines's editor each line of it is tinted in his color, the space past a line's end is not, and his caret stands at the end he dragged to
- Theo types over his selection: the tint goes, and his caret stands after the new letter
- Ines undoes her own word while Theo is in the document: both carets stand where their text is

## User interactions

- Ines clicks right on Theo's caret line: her caret lands on the byte under it, as if the line weren't there
- Ines arrows past Theo's caret: one press a letter, none spent on it
- Theo's name shows as he writes and is gone a moment after; the pointer near his caret shows it again, and away from it hides it
- Theo writes at the right end of a full line: his name turns to the left, and the editor gets no sideways scrollbar

## Edge cases

- Ines types right at the end of what Theo has selected: the tint and his caret stay on his text, ahead of hers
- Ines types right where Theo's resting caret stands: it goes after her text, and stays there. Miss-analysis: the page's wiring read `doc` inside an effect, so each key wired it again and put both people back where they started; no row typed at a resting caret
- After a peer writes right at the person's own caret, a pin at the same byte has the caret's own box: a letter, a line break, a block, an Enter in a numbered list, a replacement around it, and an Enter at a paragraph's end, where the two keep different bytes and still show in one place
