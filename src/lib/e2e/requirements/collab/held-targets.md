# Feature: a card or menu over part of the document, while another editor writes

A card or menu the person opened over a link, a stretch of text, a block or a table cell keeps that place while writes land elsewhere, the author's own undo included. It closes, or its row writes nothing, only once a write lands inside it. The page is `/test/collab`, with the writes arriving through `applyChanges`.

## Happy paths

- the link card is open on a link and a block is written above it: the card still shows that link, and Enter saves the new address into it (miss-analysis: the card held a block path, and no row wrote above it while it was open, since only a host's draft could)
- a new link card holds a half-typed address while writes land in another block, just before its text and above the whole document: the address stays, and Enter links the text it was opened over (miss-analysis: the card closed on any write, and no row wrote while it was open)
- a block's menu is open and a block is written above it: Remove removes that block, and Move up moves that paragraph (miss-analysis: each row kept the block path from when the menu opened, and no row wrote between the right-click and the pick)
- a table cell's menu is open and a row is written above its row: Delete row deletes the row the menu was opened on (miss-analysis: the menu kept the row's index, and no row wrote inside the table while its menu was open)
- a block is dragged by its handle and a block is written above it mid-drag, at the top level or inside a list: the dropped block is the one picked up (miss-analysis: the drag kept the block's path from the press, and no row wrote during a drag. Inside a list, the drop then checked the list's path from the press, and the row only dragged top-level blocks)
- a picture's alt or a link's address is half typed, at the top level or in a quote, and a peer writes a block above, text before it, text right at its start, or inside the same field: the field stays open and focused, Enter leaves both people's text in both editors, and the undo after it takes back only the person's (miss-analysis: the held-target rows had the link card and not the picture's field, which wrote its draft as the write closed it, over the document from before that write)
- a formula's source is half typed and a peer writes a letter or a block above it, a letter below it, or either in the same quote: the text and the caret stay, leaving the formula writes it beside the peer's, and an undo takes back only the person's (miss-analysis: each write redraws every block with its bytes unchanged, which filled the source from the stored text again; the rows that wrote under an open source always changed that block's own bytes)
- a plugin's rows are open over a selected word and text is written before it: the picked row rewrites that word, on the editor route with its counting action (miss-analysis: the row's draft opened at the pick, reading the menu's offsets in newer bytes, and the held-target rows never listed a plugin's rows as a holder)

## Edge cases

- a peer deletes the picture whose alt is half typed: the toolbar closes, and the picture now in its place keeps its own alt
- a write lands inside the text a new link card was opened over: the card closes
- a write lands inside the block a menu was opened over: the picked row writes nothing
- a write lands inside the word a plugin's rows were opened over: the picked row writes nothing
- a write lands inside the cell a table menu was opened on: the menu closes
- the author's own undo takes out a row above while a table cell's menu is open: Delete row deletes the row the menu was opened on (miss-analysis: no row undid while a menu was open, so the stale index went unseen)
