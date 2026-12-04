# Feature: selection toolbar

The editor's own formatting popover, mounted by `Editor.svelte` in every mode but
reading and turned off by the `selectionToolbar` prop (the `/test/editor` harness
takes the default; `showcase-chrome.md` pins the showcase, which ties it to live
mode). It is built purely on the public API a host's own toolbar would use:
`getEvents().on('selectionChange')` for lifecycle, `getRects().rangeRects` to place it
against both a cross-block and a single-block selection, `normalizeSelection` to order
the endpoints, `getBlockKindAt` to exclude a rectangle inside a table, and the command
API for every button: `runCommand(id)` rather than a synthesized chord, greyed out by
`canRunCommand(id)` and painted pressed by `isCommandActive(id)`. It is a
`position: fixed` card in the shared `.md-menu` styling, opening below and to the
right of the selection.

## Happy paths

- selecting text inside one paragraph opens the toolbar like a menu: below the
  selection's last rect and to the right of where it ends, never over the text
- a cross-block selection places the toolbar the same way, off the rects of the block
  the selection ends in (through the public `rangeRects`), and off the start block's
  rects when the end block yields none
- a cross-block selection that ends in a table cell hangs the toolbar below and right of
  that cell, so no selected cell sits under it

## A plugin's selection action

With `?actions=on` the harness lists a plugin value whose selection action, `Shout`, counts how
often its rows are asked for; its one row, `Upper`, writes the captured text upper-cased.

- Selecting text shows a `Shout` row in the bar. Moving the selection twice redraws the bar and
  asks for no rows; clicking `Shout` asks once and lists `Upper` beside it, and picking `Upper`
  writes the selection upper-cased as one undo step.
- The `Shout` row's flyout behaves like Set heading's: a hover opens it inside the bar, hovering
  Set heading swaps one flyout for the other, and Escape closes it with the bar left up.
  Miss-analysis: the first row asserted only that `Upper` showed somewhere, so a click that hid
  the bar and opened the block menu in its place passed.

## Happy paths (state paint)

- a selection inside a bold run paints the bold button pressed (`aria-pressed`, set
  from `isCommandActive`, the state counterpart of the check that says whether a
  command can run) while the other toggles stay unpressed, and a plain selection
  unpresses it
- in live mode a selection inside a link paints the link button pressed, and a
  selection in the plain text beside it unpresses: the link editor is not a mark,
  so its state is the construct its card would edit
- clicking the link button while it paints pressed opens the card for that same
  link, with its URL and the field focused: the painted state and the click resolve
  one construct, so a button that looks pressed is never inert

## User interactions

- collapsing the selection (click) hides the toolbar
- clicking the bold button wraps the selected word: the button cancels its own
  mousedown default, so the caret never leaves the document and the command has a
  focused block to run on
- a selection that starts mid-line and wraps onto later lines hangs the toolbar where
  it ends: at the end of its last line, not off its first line (rect[0]) and not off
  the union of every line, whose right edge is the paragraph's
- a cross-block selection leaves the format toggles live and greys out only the
  link editor: the toggles have a cross-block handler behind them, while the link
  editor works from one block's offsets and a range across blocks gives it none
- a cross-block selection offers the "Set heading" row as a single-block one does,
  and its Heading 2 makes every text block the selection reaches a level-2 heading,
  keeping the selection; a labelled row the command declines would leave the bar
  rather than sit there greyed out (a mark button only dims, which keeps the icon
  bar's shape)
- the "Inline code" row survives the same selection and wraps each block's covered
  run on its own: it has the cross-block handler the other toggles have, so the bar
  offers exactly what the commands accept
- clicking the bold button over a cross-block selection wraps every block the range
  touches, and its `aria-pressed` turns true once they all carry the mark: the
  pressed state is read from the same coverage the click writes
- the strike button over a lone delimiter byte of `~~a ~b~ c~~` leaves the bytes and
  the selection exactly as they were: the bar paints pressed because a run covers
  the byte, and there is no content inside it to unformat
- the strike button over the nested `~b~` splits the outer run around it
  (`~~a~~ b ~~c~~`) and unpresses: shedding only the inner run would leave the
  selection struck through under a bar that just said it was not

- the "Set heading" row opens a picker whose rows run `runCommand('heading.cycle', level)`:
  Heading 2 re-marks the selected block as `## `, Normal text (level 0) strips it back to
  a paragraph, through the same handler the `Mod+0`..`Mod+6` chords take
- the editor's own right-click menu opening over the selection hides the bar (the
  `menuChange` channel), and closing it brings the bar back over the selection that
  still stands

## What the bar offers per block

The bar offers what the block under the selection runs, and greys what would do nothing there.

- a selection in a table cell keeps the marks and the "Inline code" row and drops "Set
  heading", which a cell doesn't run
- a selection in a code block shows no bar: none of its marks has anything to act on
- in source mode the link button is greyed out, since no card opens there
- in live mode the link button greys over a range that crosses bold text, where a link
  can't be made
- a finger's range in a code block keeps the bar for its clipboard row alone, since the
  bar is the only menu a finger's range gets

## Edge cases

- a bar with no room below the selection moves above its first rect, and one at the
  right edge of the viewport is pushed left; the top of the editor root, where the
  host's own toolbar ends, is as high as it can go
- the bar is placed again on scroll and resize as well as on selection change, so it
  stays with the text it acts on
- typing at a caret asks none of the bar's buttons anything: a caret gets no bar, and
  every keystroke moves the caret

## Miss-analysis

- The wrapped-selection row was loosened to "below the first line" when the bar moved to
  the last line, which a bar hung off the first line or off the union also passed, so no
  row held where a wrapped range puts it
- The only cross-block placement row ended in a paragraph, so a range ending in a table
  fell back to the start block's rects and put the bar over the rows it had selected,
  and no row placed it there
- The pressed state was a per-command lookup in the mark rows that returned before
  reading anything, and no scenario at any layer ever asked a command that is not a
  mark what it painted, so every command id with no mark row went unasserted
- Nothing ever clicked a button the state read had just turned on, so the one state
  the showcase can actually paint (a range inside a link, where the create path
  declines the bytes) stayed inert while the suite stayed green
- Nothing clicked a toggle over a selection of delimiter bytes, so a click that
  writes the bytes unchanged, collapses the selection onto a caret and charges an
  undo entry for it had no scenario at any layer (GH #218)
- Every cross-block scenario asked the marks row what it showed and nothing ever
  asked the labelled rows, so the heading picker stayed on offer over a range that
  gave it no single block to act on (GH #324); the census over that code read the
  block vocabulary and never the published toolbar ids, so the handler was recorded
  as safe across a range for a reason that only held inside one block
- The admissibility rows asked a stand-in paragraph that answers every command, so no
  row asked a cell about a heading level or a code block about a mark, and the bar
  offered both
- No row counted what a keystroke spends on the bar, so every caret move asking every
  button went unseen until the link button's answer got slower
- Both shapes are source-mode only, which is why they are pinned there alone: in a
  mode that hides markers the caret stops only at visible positions, so a selection
  can open at the inner run's opening delimiter but its next stop is past the
  content, never inside a delimiter run
