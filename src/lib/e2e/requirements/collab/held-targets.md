# Feature: a card or menu over part of the document, while another editor writes

A card or menu the person opened over a link, a stretch of text or a block keeps that place while writes land elsewhere. It closes, or its row writes nothing, only once a write lands inside it. The page is `/test/collab`, with the writes arriving through `applyChanges`.

## Happy paths

- the link card is open on a link and a block is written above it: the card still shows that link, and Enter saves the new address into it (miss-analysis: the card held a block path, and no row wrote above it while it was open, since only a host's draft could)
- a new link card holds a half-typed address while writes land in another block, just before its text and above the whole document: the address stays, and Enter links the text it was opened over (miss-analysis: the card closed on any write, and no row wrote while it was open)
- a block's menu is open and a block is written above it: Remove removes that block, and Move up moves that paragraph (miss-analysis: each row kept the block path from when the menu opened, and no row wrote between the right-click and the pick)

## Edge cases

- a write lands inside the text a new link card was opened over: the card closes
- a write lands inside the block a menu was opened over: the picked row writes nothing
