# Feature: the carousel, at rest, stepping and following the caret

A `:::carousel` box shows its pictures one at a time under its title line. Driven on
`/test/plugins?seed=carousel` in live mode: `Before`, a carousel "Hike, May" of three pictures (the
middle one has no alt), a `:::note` beside it for scale, then `After`.

## Happy paths

- At rest: the title line with three dots (the first current), the first picture in a 3:2 frame, its alt "The ridge" as the caption, and no arrows
- The pointer over it, or the caret on its title line: the next arrow shows, the previous one stays hidden at the first picture
- The next arrow: the strip steps to the second picture, the second dot is current, the caption names picture 2 of 3, the note below holds still and a caret in `After` stays there

- The third dot: the strip steps to the third picture, its caption "Cloud coming in"
- Every slide stops a swipe, so a quick flick on a phone moves one picture on (the flick itself is the phone rows', `mobile/android.md`; here the slides' style is read)
- With an image import, the pointer anywhere over the right end of the title line, top to foot: it's on a dot or on the `+`, never on the title or a gap between them, and the cursor is a hand
- Eleven slides: a counter "1 / 11" in place of the dots, level with the title; ten slides: ten dots
- ArrowDown from `Before`: the title line, then each picture in turn with the strip following, then the note; ArrowUp walks back
- End then ArrowRight, and Home then ArrowLeft, walk the pictures the same way
- Enter on the title line: the first picture is selected, with its picture UI, and nothing is written; Enter again opens a line after it
  - Miss-analysis: Enter from a title was only asked of a body that starts with text, where the caret shows; beside a picture it's a sliver at the picture's foot, and the next letter went into the slide
- "Ungroup pictures" in its menu: `Hike, May` as a paragraph, then the pictures as they stood, no colon lines, the caret at the first picture's start; one undo puts the box back

## Edge cases

- The last picture shown: the next arrow is disabled and a step past it lands nowhere new
- The next arrow pressed twice inside one step's 180 ms: the strip steps two pictures
- The step slides over 180 ms: right after the press the strip hasn't moved yet; with reduced motion it is there at once (not run on Firefox, whose driver emulates no media)
- The caret on the picture with no alt: the caption says "Add alt text"; that picture shown with the caret elsewhere: the caption is blank
- An edit in the third picture's line, the strip stepped back to the first, then Ctrl+Z: the strip shows the third again
- The caret in the last slide as that slide goes (its picture deleted; a line opened after it, taken back or undone): the carousel stays drawn and shows the slide the caret is in
- Find of a word in a text slide off to the side: the strip shows that slide
- Empty, as the insert row writes it (`:::carousel` and `:::` with a blank line between): the title line says "Title" and one line says "No pictures yet." (with a host that imports images, it goes on "Drop or paste some, or add pictures.", the last two words a button); no frame, dots or caption. A box with no line between its colon lines says the same

## User interactions

- A picture clicked: Finn's picture UI shows and the arrows stay hidden, even with the pointer over the frame
- ArrowRight or ArrowDown from a selected picture to the next, a small picture and a wide one: no picture UI shows, in the strip or outside it, on any frame of the step, and the editor gets no sideways scrollbar; once the strip rests it's on the new picture
  - Miss-analysis: the frames were read for a UI that shows, and a hidden one still took room past the editor's right edge, so a scrollbar came and went; only Firefox said so, as a size report loop
- A picture selected, then a sideways swipe (a horizontal wheel) to the next slide: the picture UI goes; swiped back, it's on its picture again
- The same swipe with the alt field open: the field keeps focus and its text, and Enter still writes it
- On a phone (touch, no hover): no arrows; a tapped dot still steps
- On a phone column the empty hint (the long one, with an image import) wraps to two lines under the title and the box grows to hold it

## Each mode

- Source mode: the box as an unclaimed `:::` box draws it, every picture stacked under the opening line, a rule down the left, no dots, arrows or caption
- Print: every picture stacked, no dots, arrows or caption (not run on Firefox, for the same reason)

## Miss-analysis

- The caption kept a minimum height, not a height, so an empty caption drew 4px shorter than one with an alt and the page under it moved on a step; the row comparing the note's top before and after a step caught it before it shipped
- The rule hiding the arrows over a selected picture was outweighed by the hover rule's selector, so they showed over Finn's resize pill; the first row read the arrows mid-fade and passed for the wrong reason, and only reading them once their fade is over, beside a control that shows them, went red
- The print rule was outweighed by the strip's own, so paper got one picture; the row reading every slide's box under print media caught it
- With no image import the empty hint still said "Drop or paste some.", though a dropped or pasted file does nothing then; the row pinned the copy without asking whether it was true
- The empty hint was laid over the blank slide from the box's foot, so on a phone its second line ran up over the title; every empty row ran at the 900 px column
- A second press of the next arrow during a step stepped from the slide the strip was leaving, since the step's own scroll was read back as a swipe; every step row pressed once and waited
- Finn's picture UI is drawn over the editor, outside the strip, and heard no scroll inside the editor, so a step left it 1,151px off its picture; the overlay rows moved pictures only by the page, an edit or a load
- The last slide taken away with the caret in it (a delete, an undo) broke the drawing, which read the slide the caret had stood in; the removal rows took a middle slide or left the caret outside
- The picture UI jumped to the picture a step was bringing in, up to a frame's width off, and rode in with it; the overlay row read where it sat once the strip rested, never a frame on the way
- A flick on a phone went past a picture, since the strip stopped at the nearest slide to where the flick died; the phone row swiped slowly
- The `+` was shorter than its line, so the title's text cursor showed above, below and beside it; the rows pressed its centre
