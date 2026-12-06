# Feature: Closing the find bar puts the selection back, whichever way it closes

The find bar saves the document's selection when it opens and puts it back when it closes. Escape
in the bar and the bar's close button are two ways to close it, so they leave the same selection.

## Happy paths

- A rule held whole by a drag, the find bar opened, then closed by Escape or by its close button:
  the rule is held again, focus on the editor's hidden input, and a typed `m` replaces the rule.
  - Miss-analysis (#886): the close rows closed the bar over a caret in text, where the root
    never owns focus, so none saw the root run the same Escape a second time over the held range.

## Edge cases

- A rule focused by a click, the find bar opened, then Escape: the rule has focus again, and a
  typed `m` opens a paragraph below it.
