# Feature: a paste waiting on its clipboard keeps its place

A paste can wait before it lands: a menu's Paste reads the clipboard first, and an image waits on
the host's import. The editor holds the place the paste was made at as bytes while it waits, and
reads it back when the wait ends, so the place moves with its bytes through any write that lands
meanwhile: the host's, a collaborator's, or the person's own typing. A write that replaced bytes at
the place declines the paste.

## Happy paths

- an image pasted over a range across blocks, at a gap caret, or on a block focused whole, while
  the host commits a paragraph above it: the image lands where it would have with no write, under
  the new paragraph, and the editor stops recording writes for the place
- an image pasted over a range across blocks while the host rewrites the block the range ends
  before: the image lands over the range, and the rewritten text stays
- an image pasted at a caret in `alpha beta`, after `alpha `, while the host writes `XX` at the
  document's start: it lands after `alpha `, in `XXalpha <image>beta`
- the same, while the person clicks into `alpha` and types `Q`: it lands after `alpha `, in
  `alQpha <image>beta`
- the same, one paragraph down, while the person presses Enter at the end of the line above and
  types `new`: it lands after `alpha `, one block lower
- an image pasted over `one` in `alpha one two` while the person clicks into `alpha` and types `Q`:
  it replaces `one`
- the block menu's Paste at the caret after `alpha `, while the host writes a paragraph above before
  the clipboard answers `PASTED`: `PASTED` lands after `alpha `, under the new paragraph (on macOS,
  which selects the word under a right-click, `PASTED` replaces `beta`)
- the block menu's Paste over `one` in `alpha one two`, while the host writes `XX` at the start:
  `XXalpha PASTED two`
- Replace with clipboard on a rule focused whole, while the host writes a paragraph at the rule's
  start: the rule is replaced, and the new paragraph stays

## The caret after a late landing

- nothing done while the image waited, or only the host's own `edit()` write, or a peer's
  `applyChanges`: the caret lands after the image, as a paste with no wait leaves it; so it does
  at a gap caret the host's write cleared
- an image pasted at a caret in `alpha beta`, after `alpha `, while one host draft writes `A`
  over the first letter and `TA` over the last two: it lands at its place, in
  `Alpha <image>beTA`, and the caret lands after the image
- the person acted while it waited (typed, pressed Backspace or Enter, clicked, or a host's
  `insertMarkdown` they asked for): the caret stays where they left it; text they typed at the
  place stays in front of the image, so `QQQ` typed at the caret leaves it after `QQQ`; a caret
  past the place moves on by the image, a click into another block stays there, and a gap caret
  the person moved to stays
- a paste declined because a write removed the place moves no caret
- an image pasted in one editor while the person types in another on the page: the image lands in
  the first, and focus and the caret stay in the second
- an image pasted over a range across blocks while the person clicks into a field outside the
  editor: the image lands over the range, and focus stays in the field
- an image pasted at a caret while the person clicks the page outside the editor: the image lands,
  and no caret comes back
- an image and the block menu's Paste waiting together at one caret, released in either order with
  nothing done: neither landing is the person's act, so the caret ends after the last to land;
  with a letter typed between the two, it stays after the letter (on macOS the right-click that
  opens the menu selects `beta`, so the Paste replaces it, and the image lands in front of
  `PASTED` in either order)
- a host's `insertMarkdown` from its own button, which holds focus, over a range across blocks:
  the caret lands after the insert, in the editor, as it does with no wait

## Edge cases

- a block written exactly at a held boundary (a gap caret, or under a block focused whole): it lands
  in front of the image, and the image after it, whichever side of the boundary its bytes were
  written at
- a held boundary stands while either block beside it does: with the block after a gap removed,
  the block before a gap removed, or the block focused whole removed, the image lands where the
  boundary was
- Enter pressed in a list item at the place: the image lands at the start of the item Enter opened

## Error cases

- an image pasted over a range across blocks while the host rewrites text inside the range: nothing
  lands, as before (the host hears of it on `error`, pinned by
  `test/plugins/unit/whole-paste-rewrites.svelte.test.ts`)
- a hook that throws, or answers null, while it holds a caret's place: nothing is written, and the
  editor stops recording writes for the place
- the block menu's Paste whose clipboard read is refused, or answers empty: nothing is written and
  no `edit` event fires; the block is not asked where, so nothing on screen changes either
- Replace with clipboard on a block another writer removed meanwhile: nothing is written

## Miss-analysis

- The held paste gave up on any write at all, and a gap or a block focused whole held a path that a
  write above made name another block. The only mid-import write a row made sat at the range's own
  edge, and no row held a gap or a block focused whole across a write.
- A caret's paste kept the path and offsets it was made at, and the menu's asked the block where
  only once the clipboard answered. No row wrote in the paragraph while an import ran, or anywhere
  while a menu's read was held.
- A gap and a block focused whole held the blank lines between two blocks, so a block written or
  removed at that boundary declined the paste. No row wrote exactly at a held boundary.
- Replace with clipboard wrote by the index its block had when picked. No row wrote a block above
  it during the read.
- The landing always put the caret after the paste, so a person typing meanwhile saw it jump back.
  No row read the caret after anything the person did during a wait.
- The caret kept past the place, a click into another block, a gap caret and focus moved off a
  range had no row, so breaking the mapping, the selection or focus signal, or the gap caret's
  keep left every row green.
- A selection gone at the landing read as the person having acted, so a gap caret a host's write
  cleared left no caret at all. The only host-write caret row pasted at a caret in text, and no
  row clicked away from the editor to tell the two apart.
- An edit from another waiting paste's landing read as the person's, so two waits in flight left the
  caret between them. Every caret row ran one wait at a time.
- Focus outside the editor at the landing read as the person having acted, though a host's button
  held it from the gesture on. Every caret row pasted from inside the editor.
- The drafts' record read a draft as one run from its first change to its last, so a draft writing
  on both sides of a held place took the place in and the image was lost (watched on that record:
  `Alpha beTA`, the caret left at its place). No row wrote on both sides of a held place in one
  draft.
- A peer's `applyChanges` during the wait read as the person acting, so the caret stayed in front of
  the image. The caret rows wrote only through a host draft, whose sniff named drafts alone.
- The menu's rows at a caret expected the right-click to keep the caret, which macOS does not: it
  selects the word under the press. They merged on Linux runs alone; only the macOS nightly opens
  a menu there.
