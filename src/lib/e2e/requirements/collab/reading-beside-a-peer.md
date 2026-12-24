# Feature: reading beside a peer

Someone else's write leaves what B's reader sees, and B's caret, where they were. The page is `/test/collab`, two editors kept in step with `applyChanges`, B below.

## Happy paths

- B scrolled to the end of 200 paragraphs, a peer's letter goes into the first paragraph: B's last lines stay within a pixel (B's own scroll may move, to hold them).
- The same with a peer's paragraph put in above the view: the last lines stay.
- B's caret in paragraph 60, B scrolled to the top, A writes a paragraph above paragraph 10 (relayed into B): B's caret block stays mounted and keeps focus. Miss-analysis: the pin rows ran in one editor, and none renumbered a focused block from the other editor's write.
