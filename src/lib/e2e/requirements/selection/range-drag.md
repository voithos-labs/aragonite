# Feature: dragging a range across blocks

Press inside a range the editor paints across blocks, or over blocks it holds whole, drag, and
release: the range moves. Every editor we tried does this (ProseMirror, Tiptap, Lexical,
BlockNote, Milkdown, CodeMirror, a plain `contenteditable`), and a click with no movement drops
the range and puts the caret where it was pressed. The paint itself is the drag source
(`selection/range-drag.ts`): while a range is painted, its rects take the mouse and are
`draggable`, so the drag is the browser's own and can leave the editor. The drop is stage 6's
(`selection/selection-drop.ts`): one core answer over the range, one commit, one undo step.

Where the drop lands decides what happens to the source:

- in this editor: a move, the same bytes as Ctrl+X, a click at the drop point, Ctrl+V
- in another aragonite editor on the page: a move, each editor undoing its own half
- anywhere else (a textarea, another app): a copy, since no browser tells the source a moved drop
  from a cancelled one

The paint only takes a mouse or a pen (`(hover: hover)`); a finger keeps the touch path.

## Happy paths

- drag a range across three paragraphs two paragraphs down: the document equals the cut, a click
  past that line's end and a paste; one undo puts the bytes and the range back, redo moves it again
  - Miss-analysis: a press inside a painted range always started a new selection, so no spec
    ever dragged one; the drop core's held-range input had no caller
- drag a range across list items below the list: as the cut, click and paste give
- drag a rule and a heading held whole past the last line: as the cut, click and paste give
- drag a range from a heading's end into a quote's first word onto that word's end: as the cut,
  click and paste give (the core's mapping across the lines the cut joins upward)
- drag a range into a textarea on the page: the textarea gets the range's Markdown, the editor
  keeps its bytes and its range
  - Skipped on Firefox over BiDi and on macOS WebKit, where the drag is fired by hand and a fired
    drop lands nothing in a textarea
- drag a range from one editor into another on `/test/multi-editor`: it leaves the first and lands
  in the second, also when the drag ends before the paste does, and neither editor records writes
  for it after
  - Miss-analysis: Playwright's Chromium ends a drag after the paste and the removal have run, so
    a drag that let go of its range at its end passed every Chromium row
- drag a range out of the second editor on `/test/multi-editor` and cancel it: neither editor
  records writes for it
- with the copy key held, drop a range in this editor: the range stays and a copy lands
  - Skipped on Windows WebKit, which drops a held Ctrl or Alt from the drop

## Edge cases

- a range dropped on an inline formula: it lands beside the formula, where its drop caret stands

- a press inside a list held whole that is taller than the window: the drag's image is a copy of
  the list cut to the part on screen, no taller than the window
  - Miss-analysis: the drag image was read from the code, never measured, and the rows dragged
    short paragraphs
  - The row waits for the item to mount: the range paints before its end reaches the document's
    end, so a slow macOS runner once aimed at an item not yet drawn
- a drop inside the range itself: nothing is written and no undo step is added
- a drop onto a table cell: nothing is written
- a drop onto block math or a table of contents, drawn in place of its source: no drop caret, and
  nothing is written
- Escape mid-drag: nothing is written, the range stays, Backspace then removes it, and the editor
  records no writes for the drag
  - Miss-analysis: only a drop checked that the drag let go of its range
- a click sent at a cancelled drag's release over the range (Firefox sends one after Escape): the
  range stays
  - Miss-analysis: the suite's Firefox fires its drags by hand and Chromium sends no such click,
    so only a probe on Playwright's own Firefox met it
- a source swap mid-drag (`setSource`): the drop writes nothing
  - Miss-analysis: the drop's check that the document still holds the dragged bytes had no row,
    and removing it left every suite green
- a host's draft committed mid-drag above the range, between it and the drop, or below both: the
  drop moves the range's own text, wherever the write left it, and the editor stops recording
  writes for the drag
  - Miss-analysis: the only mid-drag write was a swap, so a drop that gave up on any write at all
    passed it
- the same draft written inside the range: the drop writes nothing
- with nothing written mid-drag: the drop lands as before
- a press and a move shorter than the browser's drag threshold (3 px on WebKit, 4 on Chromium
  and Firefox, measured): a click
- the selection toolbar hides while a drag is in flight, so a drop under it lands in the text
  - Miss-analysis: the bar sits just below a range, where the first paragraphs down are, and no
    spec dropped a drag there
- after a range or a word is dropped in the editor, the next selection shows the toolbar again
  - Miss-analysis: the bar heard the drag's end at the page, and a drop that lands takes away the
    node the drag began on, which then sends its `dragend` nowhere the page hears
  - Skipped on WebKit, whose driver sends no pointerup when a drag ends

## User interactions

- a click with no movement inside the range: the range ends and the caret lands at the press
- a double click inside the range: the word under it is selected
- Shift+click inside the range: the range's focus moves to the click
- a right-click inside the range: the range stays, and the menu offers Cut and Copy
- the mouse over the range shows the arrow cursor
- while the range is painted, the host page's root element sees no change: the paint lets point
  reads through by an attribute on the editor's own root
  - Miss-analysis: every row watched the editor, none the page around it, and the first build
    toggled the attribute on the page's `<html>`
- a click on a to-do's box inside the range: the box toggles, as it does outside a range (an
  image, a widget and a drawn block's button keep their click the same way; the simulation's
  range interrupts click each)
- a range made by keyboard while the mouse rests on a to-do's box inside it, then a click there
  with no move: the box toggles
  - Miss-analysis: the to-do row moved the mouse onto the box after the range was painted, so a
    paint arriving under a resting mouse was never mounted
- a word dragged and dropped, then a range made by keyboard: it drags from its paint
  - Miss-analysis: a press's end was read from pointerup and mouseup only, which Playwright's
    WebKit doesn't send after a drag, and no row made a range after one
- the block drag handle beside a range still reorders its block
- the mouse resting on a list item's text inside a range that holds the list whole shows that
  item's drag handle, as without the range, and the handle reorders the item
  - Miss-analysis: the first build pressed the grip by its box and never hovered the text, so the
    handle hidden under the paint went unseen
- a finger's tap inside the range on a touch screen: the range ends and the caret lands there, as
  before
- on a touch screen whose mouse hovers (a touch laptop), where the paint takes the pointer: a
  finger's swipe from inside the range keeps it, and a tap ends it, as without the paint
  - Miss-analysis: the finger rows ran a phone, where the paint never takes the pointer, so a
    finger meeting the paint was never mounted
