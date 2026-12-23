# Feature: Perf A/B, gestures timed on several builds

`scripts/ci/perf-ab.mjs` runs `gestures.spec.ts` against each compared build's production preview. Its `--gate` (`npm run perf:compare`) fails when the tip got slower than a release, and runs every row but the ones `OUT_OF_GATE` names, which it leaves out for time. Without `PERF_AB_BUILDS` every row skips.

## Happy paths

- Each row runs once per compared build, back to back, each time on a fresh browser context on that build's preview; the build that goes first turns with the row and the round. On each, the row loads its document, takes one unmeasured sample, then times each sample in the page from the key's keydown to the frame after the tree first changes.
- A row with a key names the plain key it is ruled to cost the same as, and the table prints the ratio to it on the same build.
- Over a range from the middle of one paragraph to the middle of the paragraph two below, in 1 MB of small paragraphs: Delete (the key of every row here), Backspace, a typed letter, a paste of one line, a paste of two paragraphs, Enter and Shift+Enter, each undone before the next sample.
- Over a divider held whole and the two paragraphs under it, to the second one's end, in the same document with its middle block a divider: Delete (the key of every row here), a typed letter, Enter and a paste of one line. No text is kept at either end, so the text and the break take a line of their own.
- At a caret in the same document: a letter typed mid-paragraph (the control), Enter at a paragraph end, a paste of two paragraphs mid-paragraph and a paste of two lines at a paragraph end.
- A word dragged in the same document, timed from the `drop` event: the middle paragraph's second word dropped at that paragraph's end (key: the paste at a paragraph end) and onto the next paragraph's first glyph (key: the paste of one line over the range). Beside them the same word cut by Ctrl+X, then pasted by Ctrl+V at its paragraph's end, the two keys' times summed.
- A finger's word in the same document, put down by two taps on a touch screen: Backspace over the middle paragraph's second word, and Ctrl+X over a one-word last line under the middle paragraph's text.
- A letter typed at the end of the first block among small blocks and in flat prose, in the first item of a giant list, at the end of a 60-line code fence in live mode, and at the end of a paragraph dense with footnote references and `[[wiki]]` links on `/test/plugins?seed=footnotes`.
- A letter typed at the end of a code fence of 500, 2,000 and 10,000 lines in live mode, and at the start of the 10,000-line fence's first line (key: its end), read on the main thread.
- The exact colours landing in a 10,000-line fence, read on the main thread: three letters typed in a burst at its end, then from the last one to the frame after the 450 ms pause that ends the burst.
- A letter typed after `foo` in a paragraph over a 5,000-row table, a blank line between, and the same with the table flush under it (key: the blank-line row).
- A letter typed at the end of a heading in the middle of 2,000 headings under a table of contents on `/test/plugins?seed=toc`, where the outline asks only the heading typed in.
- At an item end in a 1 MB bullet list: Enter, a second Enter on the item the first opened, a paste of `x\n` (key: Enter) and a paste of `x\n\n` (key: the two Enters). In a numbered list: Enter, and a paste of `x\n` (key: Enter).
- Tab on list items, read on the main thread: Tab, then Shift+Tab, at a caret in a three-item list amid 1 MB of small blocks and in the seventh item of a 5,000-item list, each pair putting the bytes back; and Tab over 20 selected items of a list amid the small blocks, timed to the frame after the last item moves, undone before the next sample.
- A row labelled "main-thread ms" reads Chromium's main-thread time (`Performance.getMetrics`) from just before each key to the frame after it, and keeps the frame timer's reading beside it.
- In a 200 KB document of plugin blocks on `/test/plugins`: a letter typed mid-paragraph in a plain paragraph (the control), a `:::note` body, a `> [!NOTE]` body and an open `<details>` body. On `?seed=footnotes`: in a plain paragraph and in a paragraph citing a footnote.
- In the same document on `?seed=hloccur`: 40 presses of ArrowRight from the start of a paragraph, a `:::note` body and a list item, each ending 41 characters in.
- At the end of the first block of small blocks, read on the main thread: a letter typed after a 450 ms pause, at 10 MB (key: a letter typed mid-run there) and at 1 MB. Each paused letter opens one undo entry, and the mid-run letters open one between them. And at 10 MB, a letter after the document is loaded again with its own bytes and a pause (key: a paused letter), the first push after a load.
- The first mount of 392k short paragraphs citing footnotes, on a fresh page each sample: from the load to the frame after block 0 shows its first reference numbered 1 (`?seed=footnotes-ref`) or its text (`?seed=callout`).
- The letters the keystroke gate (`perf-gate.perf.spec.ts`) times, read on the main thread: one at the end of block 0 of each of its typed documents (a paragraph in front of a document that opens on a container, and two live-mode ones keyed to their source twins), one at the end of a giant list's, quote's and table's first leaf, and one at the end of the first of 1 MB and 10 MB of small blocks with a listener asking each edit's place (keyed to the same letter with none), every read placing a byte.
- The first letter of a paragraph Enter just opened under the first block, with that listener, each undone.
- A letter at the end of the first paragraph of a quote six deep, over 1 MB of small blocks.
- Enter, then Backspace, at the end of the first block of 10 MB of flat prose, each pair putting the bytes back.
- Ctrl+Z on a letter typed at the end of the first block of 1 MB of small blocks, timed to the block losing it.
- Beside a peer, in the same document: a peer's letter written mid-document, read on the main thread from the write to the next frame, and the same in an item mid-way down a 1 MB list; a letter at the end of the first block right after a peer's letter (key: the letter alone); and Ctrl+Z on a letter after 50 peer letters (key: the undo alone), the peer letters staying.
- A copy right after a write, read on the main thread, in each of the keystroke gate's first-copy documents (1 MB of small blocks, a 1 MB quote, a 1 MB and a 10 MB list): a letter typed at the end of the first child and taken back by Backspace, then Ctrl+C from the middle of child 3 to the middle of child 4, timed from its keydown to the `copy` event and to the frame after. A copy that writes nothing fails.
- Shift+Tab on a nested item under a blank line in the seventh item of a 5,000-item list, each undone.

## Edge cases

- A build whose bridge lacks a call a row makes, whose route draws no footnote reference or outline, whose whole-block range reads back as another range, or whose first sample changes nothing or makes another edit reports the row as not on this ref, with the reason, instead of failing.
- A plugin row whose paragraph sits at the top level or in a quote (no plugin took the construct), or a move row with no occurrence marked, reports not on this ref.
- A peer row on a build whose bridge has no `peerWrite` reports not on this ref.
- Under `--gate`, a row in `OUT_OF_GATE` skips and writes nothing.
- A build that can't run a row ends only that build's half of it; the other builds still time it.

## Error cases

- A row that fails on one build records the error as that build's result, still runs on the others, then fails.
- A range or caret edit that leaves other bytes than its own (whitespace aside) fails the row, and so do typed letters that land anywhere but in one run at the caret.
- A key that never reaches the page fails the row at its deadline, and so does a timed sample that changes nothing.
- Undos that don't put the document back byte for byte fail the row.
- A move row whose caret ends anywhere but 41 characters into its paragraph fails.
- A pause row whose letters open another count of undo entries fails.
- A listener row whose listener placed no byte for an edit fails, and so does a peer row whose document didn't grow by the peer's letters.
