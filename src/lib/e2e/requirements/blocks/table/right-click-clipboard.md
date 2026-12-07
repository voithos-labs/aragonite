# Feature: table cell right-click clipboard

The cell right-click menu carries Cut, Copy, Paste and Paste as plain text, so the clipboard stays reachable
now that the menu has replaced the browser's own. They act on the cell's selection or
caret as it stood when the menu opened, the same as the browser's items would.

## Happy paths

- Right-click a cell with a selection → Copy: the selected text is on the clipboard.
- Right-click a cell with a selection → Cut: the selected text leaves the cell and is on the clipboard.
- Right-click a cell → Paste: clipboard text is inserted at the caret.
- Right-click a cell → Paste as plain text: the clipboard lands as text, its Markdown and the
  cell's pipe escaped. Miss-analysis: the cell menu built its own clipboard rows and never had
  this one, and no row compared its rows with the right-click menu's.

## Edge cases

- Collapsed caret: Cut and Copy are disabled; Paste stays enabled.
- Paste over a selection replaces the selected text.
- Paste over a live range (a cell rectangle, or the whole table): ends exactly as Ctrl+V over the
  same range does, and the range is gone. Miss-analysis: the list of sites that write over a
  range named the cell menu's Cut and not its Paste, so the Paste kept writing into the clicked
  cell with the range still painted, and no test picked it over a range.
- Cut is a single undo entry.
- Cut over a cell rectangle empties it exactly as Ctrl+X over the same rectangle does.
- Paste of a spreadsheet grid (tab-separated rows) fills cells from the clicked cell exactly as
  Ctrl+V does. Miss-analysis: the menu's Paste wrote straight into the cell's text instead of
  firing the paste Ctrl+V fires, and no test gave it a grid, so the skipped grid fill went unseen.
- Every Paste above works in Firefox too. Miss-analysis: the Paste handed its text over as a
  constructed paste event, whose `clipboardData` Firefox empties, and the suite ran on Chromium
  alone (#746).

- Paste picked while the host loads another document (the clipboard read held until the swap
  is done): the text lands nowhere, and the next document is exactly what was loaded

## Menu surface

- Clipboard items (Cut, Copy, Paste, Paste as plain text) appear only in the cell right-click
  menu, at its top level, in the words and order of the prose right-click menu.
- The Row and Column flyouts carry only their axis's inserts and moves, never a clipboard item.
