# Feature: A caret put back on a block with no text

A caret the editor puts back (a range collapsing, an undo, the host's `select`, the find bar
closing) can name a block that shows no text where the caret goes: a rule, a rendered equation, a
table of contents. Such a caret lands as that block's own focus, the way an arrow arriving there
does, so the next key acts on it. Each row reads the key after the landing, in source and live mode.
A block drawn in place of its text (a rendered equation, a table of contents) isn't covered yet.

## Happy paths

- A rule held whole by a drag, then ArrowDown, ArrowUp, ArrowLeft, ArrowRight or Escape: the
  rule has focus, and a typed `m` opens a paragraph below it.
  - Miss-analysis (#886): the collapse rows only read the selection the key left, never a key
    after it, and the put-back caret was written into a rule no element could focus.
- A range from inside `above` onto the rule, made by Shift+ArrowDown, then ArrowDown: the rule has
  focus and `m` opens a paragraph below it, as the same keys over a range inside `above` do.

## Every route that puts a caret back

- A rule focused by a click, `m`, then an undo: the rule has focus again and `n` opens a
  paragraph below it.
- The host's `select` with a caret on the rule: it reports the caret placed, the rule has focus
  and `m` opens a paragraph below it.
