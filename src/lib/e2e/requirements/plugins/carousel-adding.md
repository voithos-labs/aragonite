# Feature: adding pictures to a carousel

Pictures go into a carousel by a drop, by its `+` and by a paste, a slide each, in file order, as
one undo step. Driven on `/test/plugins?seed=carousel&imagePaste=on` in live mode: `Before`, a
carousel "Hike" of three pictures, `After`. The harness's image hook answers `![N](n.png)` and its
kin, and can hold an answer, refuse it or decline it. Drops go through Chromium's own drag (CDP),
with real PNG files from disk; the `+` goes through the browser's file chooser.

## Happy paths

- One file dropped on the frame's right half: a new slide after the one shown. The caret stays
  where it was and nothing takes focus; one undo takes it back
- Three files on the frame's left half: three slides before the one shown, in file order
- Dropped on the title line, even past the frame's middle: the first slide, never the title's text.
  The dots and the `+` sit on that line, so a drop on either lands first too
- Dropped on an empty carousel: the first slide, a blank line off both colon lines
- Dropped on a strip stepped to its third picture, right half: after the third, and the strip shows
  the new slide
- One slide, dropped on its right half: after it; on its left half: before it
- Dropped on a carousel inside a `:::note`: in the carousel, and the note's own lines don't move
- In source mode, where the slides stack: the slot is read down the stack, so the upper half of the
  second slide is before it
- The `+`: one picture lands after the slide shown; three land in file order. Focus stays where the
  press left it, on the `+` (in Safari, which focuses no clicked button, on the editor around it),
  no caret is placed, and one undo takes it back
- The `+` on an empty carousel, or one with nothing between its colon lines: a blank line off both
- The `+` on a carousel with nothing between its colon lines, in a `:::note` written the same way:
  the blank lines go inside the carousel, and the note's lines stay flush
- The empty line says "No pictures yet. Drop or paste some, or add pictures.", and "add pictures"
  opens the chooser too

## The cue

- A file over the frame's right half: the box takes the drag tint, a line stands at the frame's
  right edge, a tick stands between the first two dots, and the arrows hide. Over the left half:
  the line at the left edge, the tick before the first dot. Over the title line, its dots and its
  `+`: the same. The line runs the picture's height, from the frame's top to its foot
- Moved off the carousel: every cue goes
- Over an empty carousel: an accent line under its hint, and the box keeps its height (no frame
  opens under the drag)

## The wait

- A slow import: the picture, dimmed, stands in the frame, a ring stands among the dots, and the
  caption says "Adding n.png…"; the bytes don't change until it lands, then the frame shows it
- While it waits no picture moves: a dot dragged along the row shows no tick and writes nothing, and
  the menu's Move picture rows are greyed
- The waiting picture stands alone: the slide the frame showed before doesn't show through it
- A dropped picture waits the same way, through the editor's own drop
- Drawn again after scrolling far away and back, the carousel still shows a picture waiting, and
  it lands
- Typing in `After` while it waits: the letters stay where typed, and the caret stays after them
  when the picture lands. The same on the carousel's title line, and after the picture of the
  slide past the slot
- Enter at the start of the shown slide while it waits: the ring moves down a slot with it, the
  picture lands there, and the frame shows it

## Error cases

- A failed import: the caption says "Couldn't add n.png." with Retry and Dismiss; no byte
  changes. Dismiss takes the note away
- Retry hands the same picture over again and it lands at its slot, the frame showing it
- The first of three failing: the other two land, the note names the first, and Retry lands it
  before them
- The middle of three failing: Retry lands it between the two that did
- A declined picture leaves quietly: no note, no byte
- No image import from the host: no `+`, and the empty line offers none. Reading mode: no `+`

## A paste

A pasted picture waits as an added one does: dimmed in the frame, a ring at its slot among the
dots, "Adding n.png…" in the caption (on an empty carousel, in its line), and no byte until it
lands, the frame then showing it.

- At a slide's end: the ring after that slide's dot, then a new slide after it
- At a slide's start: the ring before that slide's dot, then a new slide before it
- With a picture selected: the ring after its dot, then a new slide after it; nothing is replaced
- On an empty carousel's blank slide: the wait in its line, then a blank line off both colon lines
- At the title's end: the ring first, then the first slide

Each time the picture that landed is selected.

- With a picture selected, two pictures pasted at once, one picture's Markdown, two pictures' Markdown,
  the menu's Paste, and the picture itself copied and pasted: each lands after it, a slide a
  picture, the last one selected and shown; one undo takes them away, the first picture selected again
- Text pasted with a picture selected takes the picture's place
- A picture selected outside a carousel (on its own, in a note, in a details block) is replaced

- Three pictures pasted one after another: three slides, in that order
- A picture smaller than the frame, and one larger: it waits at the size and place it lands at
- Letters typed in `After` while it waits: they stay, the caret stays after them, and the picture
  lands at its slot
- A failed paste: "Couldn't add n.png." with Retry and Dismiss, and no byte changes. Retry lands
  it at its slot, through the carousel's own add, so no caret is put after it. Dismiss takes the
  note away
- A failed paste with a picture selected: that picture stays, selected; Retry lands the new one after it
- A picture pasted in `Before`: the carousel draws no wait, and it lands in `Before`

## Miss-analysis

- The first picture into an empty carousel was written flush against both colon lines, so GitHub
  read the colons into its paragraph; every landing row ran into a box that already had children
- Nothing guarded the wait's slot read back from the editor, or where Retry puts a file that failed
  among others that landed: every wait row typed outside the carousel, and the one failing row of
  three failed the first file. The title-line drop went down left of the frame's middle, where the
  slot is the first one anyway
- A drop on the dots or the `+` landed after the shown slide, and in source mode a drop was read
  across the stacked slides: the editor read the title row only under its own text and the strip
  only sideways, and no row dropped on the carousel's own chrome or in source mode
- The waiting picture was laid at half opacity over the slide shown, so the two pictures blended;
  the wait rows checked the picture's source and the caption, never what the frame looked like
- The frame's box stood 4px above the picture, taking the drop line up into the title line; the
  cue rows checked which edge held the line, not where it ran
- The row for a paste over a selected picture held "in its place" as right, so adding pictures one
  at a time lost the one each paste landed on, and no row pasted twice
- A pasted picture showed no wait and no failure: the editor held a paste's import and told the
  box nothing, so the carousel drew only the waits it started itself, and the paste rows read
  only the bytes after
- A picture smaller than the frame waited stretched over all of it, then jumped to its own size: the
  wait had a sizing rule of its own, and the wait rows measured no picture
