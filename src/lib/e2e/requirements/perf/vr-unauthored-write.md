# Feature: A write the author didn't make leaves the view where it is

A host relaying another writer's change, or a plugin committing a draft, writes into a document the reader is looking at. The line at the top of the viewport stays where it is, whether or not there's a caret.

Fixtures: `/test/editor` (the editor scrolls itself) and `/test/page-scroll` (the page scrolls), each with a document of uneven paragraphs long enough to window and one short enough to mount whole. Writes go through `edit().replace(...).commit()`, the call a host makes. Each row reads the block at the viewport's top before the write and checks it sits within 1px of where it was after.

## Happy paths

- Scrolled to the middle, a paragraph put in six blocks above the top line: the top line holds.
- The same with thirty paragraphs, written as a replace of a whole block (the shape a host relaying a write verbatim sends): the top line holds.
- Scrolled to a find match (the find bar's Enter, pressed once the typing's scroll is over, which holds the match where it lands), a paragraph put in above the view: the top line holds. Miss-analysis: the held reveal kept its target as indices, and every placement row put its write below the target or in a rebuilt table with no new block above, so none saw a write above hand the hold to the block before it.
  - In a page-scrolling host, Firefox scrolls back to a field just typed in, a few milliseconds after the find has shown its match. An Enter in that gap found the match on screen and moved nothing, so the row read a page still at its top.
- The same with thirty paragraphs, as a whole-block replace: the top line holds.
- A held reveal on a block inside a blockquote or a list item, and a block put in above it inside the same container: the revealed block holds. Miss-analysis: the find rows held top-level blocks only, so no row followed a held block through a nested list.
- Scrolled to the document's end, a paragraph put in above the view, thirty written over a block above, or another editor's paragraph through `applyChanges`: the last paragraph holds. Miss-analysis: every hold row scrolled to the middle, so no correction met the browser's clamp at the end, where a block the write slid into view was still to be measured.
- The same in reading mode, through `applyChanges` (`edit()` refuses there): the last paragraph holds.
- Scrolled to the document's end, a paragraph above the view removed, by the host or through `applyChanges`: the last paragraph holds. Miss-analysis: the end rows put text in above or removed the top line's block, so none shortened the page above the view, where the browser clamps the scroll before the correction lands and the correction then counts the shrink twice.

## Edge cases

- The top line's block starts less than a pixel below the viewport's top, so a sliver of the block above still shows, and a paragraph goes in at that boundary: the top line holds. Miss-analysis: every hold row put a block across the viewport's top, so none saw the pick land on a sliver of the block above.
  - Skipped in host mode below the windowing budget: there the browser's own scroll anchoring holds the page, and it anchors on that sliver.
- A caret off screen below the viewport, and a paragraph put in between the top line and the caret: the top line holds. Miss-analysis: the rule for the caret's block only asked whether it sat below the viewport's top, and no row put the caret past the bottom.
- The page above the editor in view, a caret just below the view, and a paragraph put in between the editor's top and the caret: the top line holds. Host mode only, since the editor's own scroll has nothing above its first block. Miss-analysis: every caret row scrolled the editor's top out of view, so none saw the view's bottom measured from the editor's top instead of the page's.
- Scrolled to the document's end, the block at the top line removed: the last paragraph holds. Miss-analysis: no row removed a block at the end, where the list's box let go of its height before the block that came into view was measured, so the page shrank under the scroll and the correction counted the shrink twice.

## User interactions

- Control: scrolled to the middle, a paragraph put in below the view: the top line holds.
- Control: a caret on screen, a paragraph put in above the view: the top line holds.
- Control: a caret on screen, a paragraph put in between the top line and the caret: the caret's block holds and the top line moves down by the paragraph.
  - Skipped in Firefox and WebKit in host mode below the windowing budget: there the browser's own scroll anchoring holds the page, and those two anchor on the top line, so the caret's line moves (#904).
- Control: the author presses Enter at an on-screen caret and types: the top line holds.
- Control: a caret scrolled off screen, a paragraph put in above it by the host, then Ctrl+Z: the paragraph is gone and the caret is on screen again.

## Error cases

- No uncaught page errors during the write or the reflow after it.
