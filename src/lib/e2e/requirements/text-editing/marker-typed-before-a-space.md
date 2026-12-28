# Feature: A marker typed in front of a line that starts with a space

Enter at `say| here` leaves a line that starts with a space nobody sees. The first character of a marker typed there meets that space and finishes the marker at once, and the caret moves past the space, in front of `here`. What is typed next still goes right after what was typed: the document holds the bytes in front of the line, the whole text typed, and the line as it was.

## Happy paths

- `# `, `## A`, `#tag`, `- A`, `-5`, `* A`, `*b*`, `+ A`, `+1`, `1. A`, `1.5`, `1) A`, `> A`, `>x`, `- [ ] A`, `--- `, `| a |`, `- # A` and `> - A`, each typed key by key in front of ` here`: `## A here`, `1.5 here` and so on, in source, live and both preview modes, in a paragraph, a quote, a quote inside a list item and a list item's second paragraph; and in a `:::note` callout, in source and live
- The same strings in front of `here`: `## Ahere`, `1.5here`, as before (the control)
- Between the keys the caret shows in front of `here`, where the next letter appears

## Edge cases

- Random strings of markers, digits, letters and spaces, in front of lines that start with a space or with the rest of a marker (`. here`), in the document, a quote, an alert, and right under and right above a list: the same rule holds
- Under or above a list, the line keeps its blank line: `- A` right under `- a` gives `- a`, a blank line, `- A here`
- A list item's first line stays as it was: `# A` typed after Enter in `- say| here` gives `-  # Ahere` (the control)

The rule leaves out:

- a fence (three backticks or tildes), because the editor writes its closing line below
- a lone `*`, `_` or backtick, or an open bracket at a line's end, because the auto-pair writes a closer of its own; `*b*` types over it and is held to the rule
- a list item's first line, because the space there is the item's own marker
- a line that is a marker already (` - b`, ` > q`), because the caret then stands inside that block

## User interactions

- An arrow and back, the line-start key, Backspace over a typed letter, a click in front of `here`, Mod+B twice: each ends it, and the next letter goes in where the caret shows, `# xhere`
- Shift alone ends nothing: `#`, Shift, `x` gives `#x here`
- Text from a soft keyboard obeys the rule: `-` then `soft` gives `-soft here`; so does an IME's: `-` then `日本` composed, then `x`, gives `-日本x here`

## Miss-analysis

- `marker-typed-at-line-start.md` typed every marker in front of a letter, where the space that finishes a marker is always the user's own key.
