# Feature: a paste waiting on its clipboard keeps its place

A paste can wait before it lands: a menu's Paste reads the clipboard first, and an image waits on
the host's import. The editor holds the place the paste was made at while it waits, and the place
moves with its bytes through any write outside it that lands meanwhile (the host's, a
collaborator's). A write that replaced bytes at the place, or one the editor cannot tell apart from
that, declines the paste.

## Happy paths

- an image pasted over a range across blocks, at a gap caret, or on a block focused whole, while
  the host commits a paragraph above it: the image lands where it would have with no write, under
  the new paragraph, and the editor stops recording writes for the place
- an image pasted over a range across blocks while the host rewrites the block the range ends
  before: the image lands over the range, and the rewritten text stays

## Error cases

- an image pasted over a range across blocks while the host rewrites text inside the range: nothing
  lands, as before (the host hears of it on `error`, pinned by
  `test/plugins/unit/whole-paste-rewrites.svelte.test.ts`)

## Miss-analysis

- The held paste gave up on any write at all, and a gap or a block focused whole held a path that a
  write above made name another block. The only mid-import write a row made sat at the range's own
  edge, and no row held a gap or a block focused whole across a write.
