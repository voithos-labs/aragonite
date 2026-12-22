# Feature: composing a word beside a peer

A person composes a word with an IME in editor B while another person's changes reach B through `applyChanges`. The page is `/test/collab`; B's host records every `edit` it hears. The composition runs through Chromium's CDP driver; the other engines have no driver that composes, so the spec skips there.

The base is `# Notes`, `Alpha paragraph`, `Beta paragraph`; the word `かん` is composed right after `Alpha`.

Miss-analysis: every remote-write row typed with keys, and none composed while a write arrived, so a peer's write that redrew the composing block, dropped the word and put it a letter off was never seen.

## Happy paths

- A 1-, 2- or 5-letter peer insert before the word (`AlXpha`), mid-composition: the composition carries on and ends `AlXphaかん paragraph`; B's host hears the peer's change, then `かん` at the point that change moved it to; A ends the same.
- The same at the word's own point, a tie: the peer's text goes first, so B ends `AlphaXかん paragraph`.
- The same after the word (`parXagraph`): B ends `Alphaかん parXagraph`, and the word's change is at its own point.

## Edge cases

- One Ctrl+Z after the word takes back the word and leaves the peer's text.
- The composition is aborted while a peer change waits: the change lands once it has ended.
- In a list item, a table cell or a code block, a peer write earlier in the same block waits, and the word lands at its own point after it.

## User interactions

- Control: a peer write into another block lands at once, mid-composition, and the word still lands in its own place.
