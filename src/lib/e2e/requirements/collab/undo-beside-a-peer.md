# Feature: undo beside a peer

An undo takes back only this editor's own writes. A peer's text survives it, and a redo puts the person's write back around the peer's. The page is `/test/collab`: B is the editor below, and a third person writes into it through the same call a host relays with.

## Happy paths

- B types `bb` at a paragraph's end, a third person's two `a`s land right after it, and Ctrl+Z in B: the `bb` goes, the `aa` stays, in both editors
- same, then the peer writes in the heading and B presses Ctrl+Y: the `bb` comes back before the `aa`, and the heading keeps the peer's letter

- B types `abc`, a peer writes `P` between the `a` and the `b`, B types `de` in the same burst: one Ctrl+Z leaves only the `P`, one Ctrl+Y brings `aPbcde` back, and the next letter lands after the `e`
- B types `abc`, a peer writes `P` inside it, Ctrl+Z: the caret goes back to where the typing began, which is after the peer's `P` (a peer's text at the caret goes before it), so the next letter lands after the `P`
- B presses Enter after the first item of `1. one`, `2. two`, `3. three`, a peer writes at the end of `three`, and Ctrl+Z: the list is as it was, numbers and all, and `three` keeps the peer's letter

## User interactions

- the host runs `history.undo` and `history.redo` on B after a peer's write, as a toolbar button does: only B's letters go and come back
- B types in a table cell, a peer writes in the cell beside it, and Ctrl+Z in the cell: B's letters go, the peer's stay

Miss-analysis: every undo row ran in an editor nobody else wrote to, so none asked what an undo does to a peer's text, and no row put a peer's write between two keys of one burst.
