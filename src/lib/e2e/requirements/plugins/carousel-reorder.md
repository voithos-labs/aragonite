# Feature: the carousel moves whole

A carousel is one thing in the document: its grip and Alt+Arrow move all of it, from the title or from
any picture (`reserved-chrome-reorder.md` is the rule every such box follows). Driven on
`/test/plugins?seed=carousel` in live mode: `Before`, a carousel of three pictures, a `:::note`,
`After`.

## The box moves whole

- Alt+ArrowDown in the first picture and Alt+ArrowUp in the middle and last ones: the carousel trades places with its neighbour, its pictures in the order they stood, the caret in the same picture and that picture shown; one undo puts it back
- Alt+ArrowDown and Alt+ArrowUp on the title line do the same
- The pointer over a picture: no picture has a grip, and the carousel's own shows
- That grip dragged below the note, and above `Before`: the carousel lands there whole; one undo puts it back

## Miss-analysis

- Alt+Arrow and the grip in a picture moved the picture inside the box, where every other box moves whole; the rows pinned that as the feature, and none dragged the carousel's own grip
