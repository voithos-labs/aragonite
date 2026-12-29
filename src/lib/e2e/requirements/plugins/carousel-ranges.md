# Feature: a carousel in a range

From outside, a carousel is one object: a range with one end outside it takes the whole box, title
and every picture. Driven on `/test/plugins?seed=carousel` in live mode, a 620 px page holding
`Before`, a carousel "Trip" of three pictures and `After`, its second picture shown.

## Happy paths

- A drag from `After` up into the frame: the box and the start of `After` are painted, a host reads and a copy holds the same text, the strip stays on the second picture; Backspace takes them in one undo step
- The twin from `Before` down into the frame: the same, from `Before`

## Edge cases

- A drag from `After` onto the title, and one from `Before` onto it: the whole box
- A drag from the frame out to `After`: the whole box, whichever end started inside
- In a list item and in a quote, a drag from the text around the carousel into its frame: the whole box, and the text around it stays
- A drag out of the title to `After` and back onto the title: a range inside the title again
- Both ends inside (the title into the frame): the title's text alone, as before
- A `:::note` in the carousel's place: the part the drag covers, as before

## User interactions

- Shift+click in the frame with the caret in `After`: the whole box
- Shift+ArrowDown from `Before`, Shift+ArrowUp and Shift+ArrowLeft from `After`: one press takes the box, the next steps past it, the strip on the second picture throughout
- Mod+A twice in a document that holds only a carousel, and Mod+A twice with text around it: the whole box is painted, the strip stays on the second picture, and Backspace leaves an empty line; one undo brings it back
- A host selecting the range it read: the same range is painted

## Miss-analysis

- Every range row around a carousel took both ends outside it, so none asked what an end on a slide covers
- Every Mod+A row started on the first picture, where a strip sent to the last one was never compared with the one it showed
- The Mod+A rows checked what a carousel alone in its document paints, title and pictures each on their own, and none pressed Backspace, which left an empty box
