# Feature: Sticky Column, a trip through the host header

A host can put its own header inside the editor (the `header` snippet). Focus that moves there
leaves the blocks without leaving the editor, so the caret stops being the editor's own. The
column an Up/Down run held has to go with it, the same as when focus leaves the editor for good.

Run on `/test/host-theme`, the one route with a header holding buttons and plain text.

## Reset triggers

- ArrowDown twice from the end of the first paragraph, click the header's mode button, Tab back
  into the first block, ArrowDown: the caret lands near the column Tab left it at, not the one the
  run held.
  - Miss-analysis: the focusout that drops the caret memory counted the header as part of the
    editor, and no test ever left the blocks for the header and came back by keyboard.
- The same trip with a click on the header's plain text instead of a button: same landing.
  - Miss-analysis: the click never left the blocks (the margin drag took it and put the caret in
    the first block), and the row stayed green because it never checked that focus went anywhere.
- Both trips check their own setup first: the arrow run left the line it started on, and Tab's
  entry stands more than the tolerance away from the run's column, where a held column and a fresh
  one would land apart.
  - Miss-analysis: the run's landing was never checked, so on Firefox, where the first click lands
    on a waved word, a spelling card that the resting pointer opened took both arrows and read as
    a column surviving the trip; the text row passed without testing anything.
