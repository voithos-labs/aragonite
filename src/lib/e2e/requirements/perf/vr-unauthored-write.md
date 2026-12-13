# Feature: A write the author didn't make leaves the view where it is

A host relaying another writer's change, or a plugin committing a draft, writes into a document the reader is looking at. The line at the top of the viewport stays where it is, whether or not there's a caret.

Fixtures: `/test/editor` (the editor scrolls itself) and `/test/page-scroll` (the page scrolls), each with a document of uneven paragraphs long enough to window and one short enough to mount whole. Writes go through `edit().replace(...).commit()`, the call a host makes. Each row reads the block at the viewport's top before the write and checks it sits within 1px of where it was after.

## Happy paths

- Scrolled to the middle, a paragraph put in six blocks above the top line: the top line holds.
- The same with thirty paragraphs, written as a replace of a whole block (the shape a host relaying a write verbatim sends): the top line holds.
- Scrolled to a find match (the find bar's Enter, which holds the match where it lands), a paragraph put in above the view: the top line holds. Miss-analysis: the held reveal kept its target as indices, and every placement row put its write below the target or in a rebuilt table with no new block above, so none saw a write above hand the hold to the block before it.
- The same with thirty paragraphs, as a whole-block replace: the top line holds.

## User interactions

- Control: a caret on screen, a paragraph put in above the view: the top line holds.
- Control: a caret on screen, a paragraph put in between the top line and the caret: the caret's block holds and the top line moves down by the paragraph.
- Control: the author presses Enter at an on-screen caret and types: the top line holds.
- Control: a caret scrolled off screen, a paragraph put in above it by the host, then Ctrl+Z: the paragraph is gone and the caret is on screen again.

## Error cases

- No uncaught page errors during the write or the reflow after it.
