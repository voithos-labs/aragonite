# Feature: a peer's write made while the editor is busy

A host can call `applyChanges` from inside the editor's own events: from an `edit` listener, while a write's caret is still landing. The change waits and lands once the caret is placed. The page is `/test/collab`.

## Edge cases

- a host draft lands in a block far below the view, so its landing scrolls; its `edit` listener writes a peer's change at the top and keeps the page busy while the person types a letter: the letter lands after the draft's text, where the draft put the caret, and its `edit` is heard after the peer's (not on Firefox, whose driver cannot leave a key waiting in the browser's queue while the page is busy)
- same again, but nothing holds the page: the draft starts from a key and the next key comes straight after it, the way fast typing sends it. A letter lands right after the draft's text and Enter splits the line there, and either one's `edit` is heard after the peer's

Miss-analysis: every remote-write row called from an idle editor, so none asked what a key does while a landing waits.
