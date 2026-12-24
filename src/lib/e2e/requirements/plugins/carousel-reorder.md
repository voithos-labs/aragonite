# Feature: the carousel moves whole, its pictures by their dots and the menu

A carousel is one thing in the document: its grip and Alt+Arrow move all of it, from the title or from
any picture (`reserved-chrome-reorder.md` is the rule every such box follows). A picture moves among
the others by its dot, dragged along the row, or by a menu row, never out of the box. Driven on
`/test/plugins?seed=carousel` in live mode: `Before`, a carousel of three pictures, a `:::note`,
`After`.

## The box moves whole

- Alt+ArrowDown in the first picture and Alt+ArrowUp in the middle and last ones: the carousel trades places with its neighbour, its pictures in the order they stood, the caret in the same picture and that picture shown; one undo puts it back
- Alt+ArrowDown and Alt+ArrowUp on the title line do the same
- Alt+ArrowUp with a picture clicked, and Alt+ArrowDown with one the arrow keys reached: the carousel moves whole there too
- The pointer over a picture: no picture has a grip, and the carousel's own shows
- That grip dragged below the note, and above `Before`: the carousel lands there whole; one undo puts it back

## The strip stays on its picture

Filmed frame by frame from the third picture: the strip's place, the current dot and the caption never show another.

- The carousel moved by Alt+ArrowDown (the caret on the title, or the picture selected), by Alt+ArrowUp, by "Move down" in the menu and by its grip, or passed by the block below: the move, its undo and its redo
- Undo of a dragged dot, the caret elsewhere: the strip goes with the picture it showed, back to that one's place
- A swipe under way as another person writes above the carousel: the strip stays where the finger has it

## A dot dragged

- The first dot past the last, the first past the second, the last before the first: while the button is down the tick stands where the picture would land and no byte changes; on release it lands there as one undo step and is shown, and a caret in `After` stays there
- The caret on a picture: it goes along with the picture that moved, at its place in the text
- The picture clicked first: its caret goes with it, and its tools show on no other picture
- A press that moves 3 px and lets go: a click, which steps to the dot's picture
- Escape while it's held: the tick goes, and the release writes nothing and steps nowhere
- Let go where it stood, after passing other places: no tick there, nothing written, no undo step
- A release the page never heard: the pointer's next move with no button down lets go, and nothing is written
- A picture another person takes away while a dot is held: the release past the end that leaves writes nothing
- A carousel in a quote, in a CRLF document: the pictures trade places and every other byte stands
- Reading mode: a drag shows no tick and writes nothing; a click on a dot still steps
- A finger along the dots of a phone's carousel, drifting down 60 px: the tick shows, the page doesn't scroll, and the picture lands
- A finger's touch taken back by the browser mid-drag: nothing is written

## Move picture left, Move picture right

- Right-click the picture shown, then its "Carousel" flyout: "Move picture left" is greyed on the first picture and "Move picture right" on the last; a pick moves it one place, shown, as one undo step
- Right-click the third dot with the first picture shown: the rows are about the third picture, and "Move picture left" moves that one and shows it
- Right-click a dot, Escape, then right-click the title: the rows are about the picture shown
- Eleven pictures, a counter in place of the dots: the rows still move the one shown
- One picture alone: both rows greyed
- "Move up" with a picture selected: the carousel moves up whole

## Miss-analysis

- A box moved in the page loses its strip's scroll, so the strip fell back to the first picture and slid out again, or stayed there under another's caption; every move row started from the first picture
- Alt+Arrow and the grip in a picture moved the picture inside the box, where every other box moves whole; the rows pinned that as the feature, and none dragged the carousel's own grip
