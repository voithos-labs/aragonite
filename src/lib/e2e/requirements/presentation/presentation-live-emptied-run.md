# Feature: live mode, a key that empties a formatted run

Live mode hides a run's delimiters while the run holds text. When a key takes the last of that
text, the run goes, delimiters and all, and nothing waits behind it: the next letter types plain,
as it would anywhere else. The grid drives every kind (`*`, `_`, `**`, `__`, `~~`, `~`, one and
two backticks, a plugin mark `==` on `/test/plugins?seed=highlight-mark`, a plugin marker pair on
`?seed=comment-anchor`, and a link), every way the run was made (typed with the auto-pair, the
chord, loaded with the document), every placement (alone on its line, in a sentence, a list item,
a quote, a table cell) and every way of emptying it. Real keys, real chords and real clicks; the
source is what each row checks.

Miss-analysis: the rows ended at the press that emptied the run, or ran a chord right after it, so
none typed the next letter after a plain Backspace, and none set the caret press beside the
selection routes, which already left nothing pending.

## Happy paths

- Backspace through a run's last letter, then a letter: the letter types plain, for every kind,
  made every way, in every placement
- Delete from the run's start, select then Backspace, cut, a word delete and a soft keyboard's
  Backspace (a `beforeinput` with no key) empty the run the same way: the next letter is plain, so
  the caret press and the selection routes agree
- a letter typed over the run's selected text stays inside the run: `**wx**`

## Edge cases

- after the emptying, a second Backspace takes the character before it (the space, or the line
  break), and the letter after it is plain
- the arrows, a click away and back, blur and focus, and Enter leave the next letter plain too
- the chord right after the emptying turns its format on, as at any other caret
- `Mod+I`, a letter, Backspace, `Mod+I`, a letter types the last letter italic, where the preview
  modes give plain: there is no shown empty pair for the chord to take
  - marked as a known failure (#917) in the spec
- one `Mod+Z` brings the emptied run back with its text, and the next letter goes inside it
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
- Every row reads the source; what the block paints is recorded beside it

## Error cases

- zero `[invariant:…]` console fires across every row (automatic via the shared e2e fixture)
