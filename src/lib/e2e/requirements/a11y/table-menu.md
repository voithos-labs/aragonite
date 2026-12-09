# Feature: Table action menu keyboard + screen-reader access

The table action menu ships with one mouse trigger, a right-click on a cell. This
covers the keyboard-only path into and through the menu, and the live-region
announcements for the structural operations the mouse path also reaches.

## Happy paths

- Shift+F10 (or the ContextMenu key) on a focused cell opens the both-axes menu and moves focus to the first enabled item.
- Arrow keys move roving focus between menu items; Enter invokes the focused item and the menu closes.
- The cell menu groups insert and move actions into Row and Column flyouts (Delete row/column and alignment stay top-level): Right on a group row opens its flyout on the first enabled item, Left closes it and returns focus to the group row.
- Left/Right arrows move focus within the alignment trio (Left/Center/Right segments) without leaving the group.
- Escape closes the menu and returns focus to the originating cell with the selection it held, so
  typing lands back in the table and replaces that selection. Miss-analysis: the Escape row typed
  at a collapsed caret only, so no row saw a selection collapse to its start.

## Edge cases

- The first focused item is never a disabled one (disabled items are skipped, not focus stops).
- Arrow navigation steps over a disabled item mid-menu, including inside a flyout: it never lands on a disabled stop.
- Arrow navigation wraps at the ends: Up from the first item lands on the last stop.
- Tab and Shift+Tab stay within the open menu, so focus cannot escape into the document behind it.
- Escape over a cell rectangle ends it with a caret at its first cell's start, as before; typing
  leaves that cell's text in place. Miss-analysis: the keep-the-selection row drew its range
  inside one cell, so no row opened the menu over a range the editor holds.

## Announcements

- Inserting a column announces via the live region.
- A move taken through the Row flyout announces the row's new position, as the chord does.
- Deleting a row announces via the live region.
