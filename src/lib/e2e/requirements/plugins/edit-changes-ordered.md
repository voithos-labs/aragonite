# Feature: `edit` changes in an ordered list

A host relays each `edit`'s `changes` to a peer, who applies them over whatever it typed meanwhile. A change that covers bytes the edit didn't change overwrites the peer's typing there.

## Regression

- Enter after the first item of `1. a\n2. b\n3. c\n`: the changes insert the new item's marker and renumber the items below by their digits; none covers `b`. Its undo removes the item and renumbers back, again with none covering `b`. Miss-analysis: every `changes` row checked that the changes applied give the document, and none asked how much they covered, so one run over the whole list passed.
