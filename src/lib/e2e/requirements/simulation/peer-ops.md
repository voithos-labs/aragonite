# Feature: typing beside a peer (note-taking simulation)

A person types into a note on the editor route while another person's words land in it, the way a host relays a peer's changes (`applyChanges`, through the route's `peerWrite`). Each run types a few words at a block's end with real keys, the peer's word landing after the first. The usual checkpoint (no error on any channel, the live tree round-trips and reads back as a fresh parse, nested state in sync) runs after each.

## Happy paths

- the peer's word lands inside the words being typed in a paragraph: one Ctrl+Z leaves the paragraph as it was with the peer's word in it, and one Ctrl+Y puts the typing back around it
- the peer's paragraph lands at the top of the note while the person types in a bulleted item: Ctrl+Z takes only the item's typing, Ctrl+Y returns it
- the peer's word, an emoji with it, lands inside typing in a numbered item, and the typing holds a non-Latin word: undo and redo as above

## Edge cases

- a peer's write never ends the person's typing burst, so the words on both sides of it go in one Ctrl+Z

## User interactions

- the caret is put at a block's end through the editor, the words are typed key by key, and undo and redo use the real shortcuts

## Error cases

- an undo that takes the peer's word, or a redo that doesn't bring the typing back, fails with both texts

Miss-analysis: the simulation never wrote into the editor from outside while the person typed, so no session reached an undo beside a peer.
