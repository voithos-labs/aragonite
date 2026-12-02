# Feature: Pointer-driven cross-block selection

## Happy paths

- Click-drag from block A into block B: enters cross-block mode with anchor at click point
- Click-drag across three paragraphs: middle block shows full-block overlay, endpoint blocks show partial overlays
- Shift+click from one block into another: enters cross-block mode

## Edge cases

- Click-drag that stays inside one block: no cross-block mode entered
- Click without shift while cross-block active: collapses selection
- Click collapse restores native caret in the clicked block: typing inserts at click point
- Shift+click back into the anchor's block of a range across blocks leaves a range in that block,
  from the anchor to the click
  - Miss-analysis: the Shift+click rows only went into another block; the extend's fold back into
    one block left no range anywhere, since only the keyboard's route writes it back.

- A block with no positions inside it (a rendered equation, a diagram, a rule) joins a drag's
  range as a unit once the pointer has crossed its centre line coming from the anchor's side.
  A sweep that only touched its edge has not asked for it, and the last focus stands until the
  pointer commits; the rule is symmetric for drags coming down onto it and up onto it.
- A drag that starts on such a block (on the equation or beside it in its box) selects that block
  alone as soon as the pointer moves, painted as a whole unit; leaving the block grows the range
  from it, and coming back takes it whole again. Focus rests on the editor's hidden input when the
  drag ends, so copy yields the block's source and Backspace removes the block, leaving the document
  the reload reads (no rule holding a bare line ending).

## User interactions

- Drag across a blockquote boundary: cross-container selection works

## Miss-analysis

- The whole-unit range was pinned by its overlay and its copy, never by what a delete left in
  the tree: the same-block delete branch had only ever met prose, whose emptied survivor is a
  legal block, so a rule emptied to its line ending sat unnoticed until a reload read it away.

## Error / degenerate cases

- pointerup during drag in the same block as pointerdown: selection stays single-block (native)
- Drag to a non-editable block (thematic break): thematic break gets middle-block overlay, not an endpoint
- Drag from block A out to block C then back into block A before release: cross-block collapses, no overlay over block B remains
