# Feature: live mode, a key that empties a formatted run

Live mode hides a run's delimiters while the run holds text. When a key at the caret takes the
last of that text, the delimiters stay, shown, with the caret between them: the line is back where
it stood right after its opener was typed, and nothing waits behind it. The grid drives every kind
(`*`, `_`, `**`, `__`, `~~`, `~`, one and two backticks, a plugin mark `==` on
`/test/plugins?seed=highlight-mark`, a plugin marker pair on `?seed=comment-anchor`, and a link),
every way the run was made (typed with the auto-pair, the chord, loaded with the document), every
placement (alone on its line, in a sentence, a list item, a quote, a table cell) and every way of
emptying it. Real keys, real chords and real clicks; the source is what each row checks.

Miss-analysis: the rows ended at the press that emptied the run, or ran a chord right after it, so
none typed the next letter after a plain Backspace, and none set the caret press beside the
selection routes, which already left nothing pending.

## Happy paths

- Backspace through a run's last letter, then a letter: the letter goes inside the shown pair and
  the run is back, `**x**`, for every kind a chord writes, made every way, in every placement
- Delete from the run's start and a soft keyboard's Backspace (a `beforeinput` with no key) leave
  the pair the same way
- select then Backspace, cut and a word delete take the run with its text: the next letter is plain
- a letter typed over the run's selected text stays inside the run: `**wx**`

## Edge cases

- after the emptying, a second Backspace takes both delimiters, and the letter after it is plain
- the arrows and blur and focus leave the caret between the delimiters, so the letter goes inside
- a click away and back with End, or Enter, leaves the pair as text, as source mode does: `****x`,
  or `**` above `x**`
- the chord that writes the pair's delimiters takes it right after the emptying, and the next
  letter is plain (Mod+B takes `****`, not `____`); so does
  the chord in any lone empty pair of its own delimiters, an opener the auto-pair just closed
  included, as source mode does
- `Mod+I`, a letter, Backspace, `Mod+I`, a letter types the last letter plain, as the preview modes
  do
- one `Mod+Z` brings the emptied run back with its text, and the next letter goes inside it
- the pair goes with its text where showing it would change the block, and the next letter is
  plain: a `**`, `__` or `~~` run alone on its line (its pair would be a divider or a fence), a
  two-backtick run alone (a fence), a `~~` run with text after it at a line's start, a `==` run
  under a text line (an underline), a bold run alone in a list item, a quote, or on the line after
  a hard break, and a backtick pair that would open a span with a run after it
- nested runs emptied by one press go together
- a backtick pair that opens nothing stays, in either of two code spans
- Backspace in the pair takes both delimiters, at once, after a click away and back, or after
  undo then redo, whether a typed, chord-made or loaded run left it, the same as for an opener the
  auto-pair closed
- a plugin marker pair keeps both sides when its text empties, and the next letter goes between
  them
- a link the press empties leaves nothing behind
- the chord with nothing typed still wraps the next letter
- unreachable, listed as skipped rows: a doubled delimiter (`**`, `__`, `~~`) typed at a line's
  start steps over its twin, so no run opens; a second backtick steps over the twin, so no
  two-backtick run is typed; no chord writes `_`, `__`, `~`, two backticks, a marker pair or a
  link; no key writes a marker pair, and a typed link ends past its destination

## Other modes

- source, preview-inline and preview-block keep the emptied pair on screen: the letter goes
  inside it, a second Backspace or the chord takes it, and `Mod+Z` brings the text back

## User interactions

- Real keys, chords and clicks only; the soft keyboard's Backspace is a `beforeinput` sent with no
  key, as a phone sends it
- Every row reads the source once the run is emptied and again after the next key; what the block
  paints is recorded beside it

## Error cases

- zero `[invariant:…]` console fires across every row (automatic via the shared e2e fixture)
