# Feature: text dropped from outside the editor

Drag text into the editor from somewhere else (a page, another app, a chip) and release it: it
lands as a paste of the drag's data would, where a click at the release point puts the caret. The
browser would write it natively instead, and every engine writes it differently: Chromium adds a
space nobody typed, paragraphs run together, a link loses its URL, a drop on a table cell flattens
lines into the cell. The editor takes the drop (`selection/selection-drop.ts`), places the caret
as a click there does, then pastes, so one gesture gives one result on every engine.

A dropped image file goes to the host's image import (`onPasteImage`) where one is installed, as a
pasted one does. Any other file is left to the browser and the host, and so is a drop something
else already handled.

## Happy paths

- drop a word between two letters: it lands there with no space added, one undo step
  - Miss-analysis: no spec dragged anything in from outside the editor, so Chromium's own drop,
    which adds a space on each side, was the behaviour every engine shipped with untested
- drop a word past a line's end: it joins the line's last word, no space before it
- drop two paragraphs (text and HTML) at a paragraph's end: they land as the paste's two
  paragraphs, not run together
- drop two paragraphs at a quoted line's end: the second keeps the quote's markers
- drop `- a\n- b` into the middle of a paragraph: it lands as the paste's list, the paragraph
  split around it
- drop a link from a page: its URL lands, not its label
- drop a word at a table cell's end: it lands in that cell
- drop a word on an empty cell: it lands in that cell
- drop two lines on a table cell: they land as paragraphs after the table, the cell untouched
- drop a word on the editor's top padding above a code block: it lands as a paragraph in the gap
- with a registered paste rewrite, drop text it rewrites: the rewrite runs, as on a paste
- with the host's image import installed, drop an image file: the import is called once and its
  Markdown lands at the drop point, one undo step
- with the import installed, drop an image file: one `edit` is heard, and a letter typed after it
  lands right after the Markdown
- with the import installed, drop an image file beside text: the image lands alone, as the same
  clipboard pasted lands
- drag a double-clicked word from one editor into another on the page: it leaves the first and
  lands in the second, focus stays in the second, Ctrl+Z there takes the landing back, and Ctrl+Z
  in the first puts the word back
  - Miss-analysis: no spec dragged between two editors, so the move the browser made natively had
    no row to keep once the editor took the drop
- the same with a copy key held through the release: the first editor keeps the word
- after a word moved from one editor into another, drop a word from another app into the first:
  it lands there as a paste, and nothing else in the first editor moves
  - Miss-analysis: every drag row ended at a `dragend` that bubbled to the page; none unmounted
    the dragged node, so the drag left noted after it was never ended
- after a word dragged into a text field on the page, drop a word from another app into the editor:
  it lands as a paste
  - Miss-analysis: no row ended a drag with the browser's own drop, after which Chromium sends
    `dragend` to the editor rather than to the rewritten node the drag started on
- live mode, drag a double-clicked bold word: the drag carries its Markdown (`**bold**`) and the
  editor's own entry, as a copy writes them, so another editor lands it as written

## Edge cases

- drop a word on an inline formula: it lands beside the formula, where its drop caret stands,
  not inside its source
  - Miss-analysis: the drop caret and the landing read the point twice, the landing as a click,
    whose snap steps into a widget's source, and no row dropped on a widget

- live mode, drop a letter at a bold run's end, a link's end and a code span's end: it lands on
  the side a typed letter takes (inside the bold, after the link, inside the code)
- with a range across blocks held, drop a word at another line's end: it lands there and the
  range ends, as a click there ends it
- the caret in a heading emptied to `# `, drop a word (focus still in the editor, as from another
  app) at a line's end below: the word lands at that line, though the heading gives way as focus
  leaves it and the lines move up
- copy a heading, then drop the same text from outside: it lands as text, not as the copy's
  heading
- hold an outside drag over a paragraph: the editor's drop caret stands at the point; carry it
  out of the editor and it goes
- hold it over an empty cell, and over the top padding above a code block: a caret stands there
  too
- hold it over a paragraph and press Escape: the caret goes with the drag
  - Miss-analysis: the caret rows ended every drag by carrying it out of the editor, and a
    cancelled drag sends the editor no `dragleave`

## Error cases

- drag a word, scroll until its block unmounts, let go above the editor, then drop a word from
  another app at a line: the word dropped lands, and the dragged word stays where it was
- on a page that cancels every `dragstart`, start dragging a word in one editor, then drop a word
  from another app into either editor: it lands as a paste, and neither editor loses or moves a word
  - Miss-analysis: the editor notes a drag at its own `dragstart` listener, and no row let a page
    listener after it cancel the drag
- drop a picture whose address is a `data:` URL: nothing lands and no undo step is added
- with no image import installed, drop an image file: the editor leaves the drop to the browser and
  writes nothing
- with the import installed, drop a file that is no image: the editor leaves it alone and calls
  nothing
- drop on a page whose own listener already handled the drop: the editor writes nothing
- drop in reading mode: nothing lands
- drop on a `toc` or on block math, drawn in place of their text: no caret shows, neither `dragover`
  nor `drop` is prevented, and nothing lands; carried across one and let go on the text beside it,
  the word lands there
  - Miss-analysis: the table mounted text targets and cells; no row dropped on a block whose
    text shows only while it is edited
- drop beside a table, where a click places no caret: both events are prevented and nothing lands
  (Firefox would write the word into the nearest cell)
- drop on the host header's text field or its own editable: neither `dragover` nor `drop` is
  prevented, and nothing lands
- drop on an editable a plugin keeps inside a block (not the block's text): the same
