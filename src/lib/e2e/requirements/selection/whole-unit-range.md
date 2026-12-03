# Feature: A whole-unit range takes every destructive gesture

A drag inside a block that holds no character position (a rule, a rendered equation) selects
that block whole: one cross-block range whose two endpoints are the same block. Focus rests on
the editor's one hidden input, outside every block, so keys and clipboard events reach the root's
handlers and text that comes with no key reaches the range. Every destructive gesture must reach
the range that way: typing, paste and cut, not only Backspace.

## Happy paths

- Drag inside a rule between two paragraphs, type `x`: the rule is gone, a paragraph holding
  `x` stands in its place, and both neighbours keep their own bytes and kinds.
- Drag inside a rule, paste `pasted`: the rule is replaced by the clipboard's block, neighbours
  untouched.
- Drag inside a rule, cut: the clipboard holds `---`, the rule leaves the document.
- Drag inside a rendered equation, cut: the clipboard holds the `$$…$$` bytes and the block goes.
- Drag inside a rule, then a letter with no key (a soft keyboard's `Q`): the hidden input holds
  focus, the rule is replaced by `Q` in its slot, and one undo brings the rule back held whole.
  The same letter over a rendered equation held whole replaces the equation.
  - Miss-analysis: every row here typed a key, which the root takes; a soft keyboard's letter
    comes with no key, and with focus on the root it went nowhere.

## User interactions

- The caret after a typed character sits after it: a second character lands beside the first
  rather than at the block's head.
- One undo restores the document after each gesture: the delete and the insert are one entry.
- The undo after a typed character puts the rule back held whole, not only its bytes: a second
  character typed straight after the undo replaces the rule again.
  - Miss-analysis: the undo scenario read the bytes back and stopped, so a restore that put no
    selection back at all passed it.
- The undo after a cut of the rule, with an edit before it, takes back the cut alone: the rule
  comes back held and the earlier edit stays.
  - Miss-analysis: the undo rows started from a fresh document, where a second undo had nothing
    left to take, so the root running the block's undo again went unseen.

- Backspace over the rule puts the caret at the end of the block above (the side Backspace
  points), so a typed `x` joins `above`.
- Delete and cut over the rule put the caret at the start of the block below, the side Delete
  points, the same as for a rule focused by a click, so a typed `x` opens `below`.
  - Miss-analysis: the unit suite for this delete had no key, and no e2e pressed Delete or cut
    over a range, so a delete that always took Backspace's side passed both.
- With nothing above and a list below, the caret goes to the start of the list's first item: a
  typed `x` lands inside it, not in the list's wrapper where it would go nowhere.
  - Miss-analysis: the delete tests here only read the bytes, and the unit suite for this delete
    only had paragraph neighbours, so a caret aimed at a list's wrapper never showed up.

## The only block

- A rule that's the whole document, dragged inside and deleted with Backspace, leaves one empty
  paragraph, and a typed `x` gives `x\n`.
  - Miss-analysis: every whole-unit row had a block on each side of the rule, so nothing asked
    what the document holds once its last block goes.
- A quote holding nothing but a rule, the rule dragged and deleted the same way, stays with its
  line emptied, since the range holds the rule and not the quote: a typed `x` gives `> x\n`.
- One undo brings the lone rule back.

## Edge cases

- The table's version of this (two `Mod+A` presses from inside a cell) reaches the same
  replace, typing and cut included; `blocks/table/clipboard-in.spec.ts` and
  `blocks/table/cross-block-delete.spec.ts` own it and must stay green beside these.
- The range is gone after the gesture: no stale overlay stays painted over the landed caret.

## A range that only touches the rule

- In `alpha`, `---`, `omega`, put the caret after `al` and press Shift+Down twice: the range ends
  where the rule starts. Backspace leaves `al` and the rule standing as a rule, and a key typed
  over the same range gives `alx` with the rule still below it.
  - Miss-analysis: every rule row selected the rule itself, and the unit rows for range deletes
    all cut into both edge blocks, so a range that merely reached a rule joined its bytes into the
    paragraph as text.
- A range that takes a table whole and reaches a rule leaves the caret on the rule, which has no
  text: a key, a paste or a composition over it lands where the table was
  (`text-over-range-syntax.md`).
