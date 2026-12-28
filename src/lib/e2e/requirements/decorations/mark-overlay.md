# Feature: Decoration mark overlay

A `mark` decoration paints a positioned overlay div over its inline range, carrying the
class the source supplies (and optional attributes) so a consumer can style it. The overlay
reads the decoration state once per block host, the same path search's own highlights take:
leaves and table cells measure their own range, and nothing paints when
no source is registered.
Sources register through the public registry, here through the e2e bridge rather than a plugin.

## Happy paths

- A mark over `[0]` 0..5 paints exactly one `.decoration-overlay` carrying the source's class,
  whose left and right edges sit on the painted word `hello`, measured off its text node
- A mark spanning a soft-wrapped range paints one rect per visual line (2+ rects), each with
  positive width: the per-line measurement the leaf's `measurePartialRects` returns
- A mark over a line of plain, bold, italic, code, struck and linked words paints one rect, in source
  and live mode, so a see-through colour is one shade across it; `view.boxesOf` answers one box for it
  too. Miss-analysis: every mark row marked plain text, where the browser answers one rect; it answers
  two for a formatted word, its element's box and its text's
- One mark over several lines of a paragraph or a code block paints a rect on each line
- Two marks in one table cell (`[0,row,col]`) paint two overlays, each over its own word
- A mark's `style` attribute is kept: a mark styled `background: rgb(1, 2, 3); left: 300px; top: 40px`
  paints that colour and still sits over its word, since the editor's placement comes last.
  Miss-analysis: every mark row painted with a class alone, so none saw the overlay write its own
  `style` over the mark's

## User interactions

- An `interactive` mark receives a real mouse click: clicking the overlay runs the source's
  `onClick`; a non-interactive mark ignores pointer events (base `pointer-events: none`)

## Edge cases

- A source whose output tracks the document repaints after an edit: typing a new occurrence of
  the marked term adds a matching overlay (the commit → notifyEdit → re-provide path)
- A marked block whose kind changes (`# ` typed at its start turns a paragraph into a heading)
  keeps its overlay, re-measured at the new geometry
- Disposing the source unpaints every overlay it produced
