# Clipboard: a lone quote marker pasted in a quote

A `>` pasted where a quote holds the caret writes the marker as typing it there does. Taken in by the quote around it, as a pasted quote with text is, it would leave no byte.

Miss-analysis: every taken-in row pasted a quote that held text, so none saw one holding nothing leave nothing.

## Happy paths

- Caret at the start of `hello` in `> hello`, `>`, `> world`, paste `>`: `> >hello`, both modes.
- A range from the start of `hello` to between `wo` and `rld`, paste `>`: `> >rld`, both modes.
- Caret on an empty quote line, paste `>`: that line holds `> >`, a blank quote line under it, both modes.

## Edge cases

- `>` with its line ending, `- ` in a list item, and a quote holding text are taken in as before (`test/range-edit/paste-marker-alone.test.ts`).
