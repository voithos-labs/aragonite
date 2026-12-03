# Feature: a shown source closes past its widget's end

A widget's source shows while the caret is in it. It stays shown while text typed at the widget's
end still joins the widget (a `#tag` has no closer, so a letter does), and closes once a key lands
past the end, so the widget draws again. Inline math's row is in `latex-inline-caret-entry.md`.
Fixture: the `tags` seed of the `/test/plugins` harness, both modes.

## Happy paths

- A tag's source entered from its end (End, then ArrowLeft twice): a letter typed there keeps it
  shown, the caret after the letter
- Then a space or a full stop: the tag draws, the caret after that key
- `#work` entered from its end: a typed `/` keeps the source shown, since a nested tag takes it,
  and so do the letters after it

## Edge cases

- A caret put at a tag's end (`setSelection`) leaves the tag drawn: the end of a tag isn't inside
  it, and a tag typed live renders as its name lands (`tags.md`)

## Error cases

- no `[invariant:…]` console messages

## Miss-analysis

- Every reveal row typed inside a widget's delimiters, so no row typed past a widget's end and
  asked whether its source should close.
