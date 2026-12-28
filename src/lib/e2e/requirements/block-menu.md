# Feature: the trailing insert row and the block menu

Below the last block sits a full-width, invisible row. Under text (a paragraph, a heading, or a
list or quote ending in one) a click on it lands the caret at the end of that text and adds nothing.
Under anything else it appends an empty paragraph and lands the caret there, so there is always
somewhere to write after a picture, a table, a fence or an equation. It shows no control of its own, since the row itself is the control, and a drag
that starts on it is the editor's own drag-select, like one from any other margin. A right-click
on a paragraph opens the clipboard rows with an "Insert block" flyout (`context-menu-insert.md`);
a right-click on a non-prose block opens that block's actions (its kind's registered rows, then
copy, replace with clipboard, move up and down, remove). Every menu is driven by pointer or keyboard without taking
focus, and announces itself on the `menuChange` channel so a host's own UI over the selection can
step aside.

## Happy paths

- clicking the tail row on a document ending in a code block appends a paragraph, and the next
  keys type into it
- clicking the tail row again, with that paragraph still empty, lands in it and adds no other
- clicking the tail row under a paragraph, a heading, a list or a quote changes no byte, and the next
  keys type at the end of its text
- with every block selected, a click on the tail row ends the selection, so the next key replaces nothing
- a drag that starts on the tail row selects into the block above it and appends nothing: the
  row's click is for a click that stayed put
  - Miss-analysis: the tail row's tests all clicked it, and the drag tests all started in a
    block, so the one gesture that begins on the row and ends somewhere else had no test at all
- the row carries no `+` of its own: empty blocks are added from the right-click menu's "Insert
  block" flyout (`context-menu-insert.md`), which the keyboard's own menu key reaches too
  - Miss-analysis: nothing asserted the row's contents, so a button could be added or removed
    without a test noticing; whether what it offered could be reached was covered only where that
    menu is tested
- a right-click on a code block opens `Block actions`; its Remove row deletes the block and the
  neighbours close up
- every right-click menu but a selected range's and a table cell's has Move up and Move down (before
  Remove on a block's own actions, after the clipboard rows on prose); each runs Alt+Arrow's move at the right-clicked
  block, and is greyed where nothing would move. Move down on a quote's line moves the whole quote,
  and one undo puts it back
- a picture clicked, then right-clicked, in a paragraph (alone or with text), a list item and a quote:
  the move rows its unselected menu has there, greyed alike, and Move down moves the same block
  - Miss-analysis: the rows were read off an unselected picture, and the one row on a selected
    picture's menu pinned the menu without them
- Move down on a code block's own actions moves it below the next block; one undo puts it back
- Remove on a code block flush between a paragraph and a table leaves the two flush, and the table
  stays a table, since it interrupts the paragraph as a heading would (regression #479;
  miss-analysis: the Remove test had blank lines on both sides of the removed block)
- type in a code block, then pick Replace with clipboard before the typing pauses: one Ctrl+Z
  takes back the replace alone and leaves the typed character
  - Miss-analysis: the menu tests picked rows on an untouched document, and the unit tests built
    the menu's wiring themselves, so the editor's own wiring of the row into the typing burst had
    no test
- Replace with clipboard writes the document's own line ending whatever the clipboard holds: a
  CRLF clipboard into an LF document lands LF, and an LF clipboard into a CRLF document lands CRLF
  - Miss-analysis: the replace tests all ran on LF documents with LF clipboards, and the paste
    tests that do mix endings never go through the menu row, which skipped the normalizing step
    every paste route takes
- ArrowUp from the first row wraps to the last selectable row; ArrowDown wraps back

## User interactions

- Escape closes the menu and inserts nothing; what the caret was in stays typable
- `menuChange` fires `true` once as the menu opens and `false` once as it closes, never at mount

## Error cases

- zero `[invariant:…]` console fires across the menu interactions (automatic via the shared
  e2e fixture)
