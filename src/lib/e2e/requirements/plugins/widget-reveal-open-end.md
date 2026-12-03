# Feature: a caret at the end of a widget that typing there extends

A `#tag` has no closer, so text typed at its end joins it. A caret at that end counts as inside
it: the tag shows its source, as it does with the caret anywhere inside. The source closes once
the caret passes the tag's end with a key the tag doesn't take (a space, a full stop), and the tag
draws again. A widget that ends in a closer (a footnote reference, a wikilink, a text directive,
inline math) keeps drawing with the caret at its end. Fixtures in the `/test/plugins` harness
(`tags`, `tags-menu`, `footnotes`, `wikilinks`, the default seed), both modes.

## Happy paths

- Typing ` #hey` at a line's end: the source shows from the first letter of the name on, and the
  caret follows each letter
- Then a space: the tag draws, the caret after the space
- A full stop after the name closes it the same way, and so does a space after a tag typed mid-line
- Typing `#work/admin`: the source stays shown through the `/`, which a nested tag takes

## Edge cases

- A caret put at a tag's end shows its source on every route the editor places it by: a paste
  ending on the tag, a pick from the `#` menu, Backspace back onto its end, undo and redo landing
  there, `setSelection` and `navigateTo`
- A footnote reference, a wikilink, a text directive and inline math stay drawn with a caret put
  at their end

## User interactions

- End on a line ending in a tag, and ArrowLeft from past a tag, leave the tag drawn with the caret
  at its end: the browser places those carets, and the edge keeps its two stops (the next
  ArrowLeft shows the source)

## Error cases

- no `[invariant:…]` console messages, the caret landing check (G1.115) included

## Miss-analysis

- Every reveal row put the caret strictly inside a widget, and every listed kind but the tag ends
  in a closer, so no row asked what a caret at an open construct's end is.
