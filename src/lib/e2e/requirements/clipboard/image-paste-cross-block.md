# Feature: image paste over a cross-block selection

An image paste replaces a multi-block selection, like every other paste route. The
range is deleted and the markdown the host hook returned is inserted at the collapsed
caret. Placement inside a single block is its own concern, covered in `image-paste.md`,
which also carries the Playwright synthetic-paste exception these specs inherit.

The image branch hands the work to the cross-block delete rather than to the block that
received the event, because that delete collapses start-wins: the receiving block is the
one merged away whenever the caret sat in the focus block, which is what a mouse drag
leaves. The cross-block code addresses the survivor by path.

## Happy paths

- Caret at the end of the first paragraph, selection extended two blocks down, image
  pasted: the covered blocks are gone, the markdown stands at the collapse point, and
  the document is one block.
- A selection anchored in a table cell is replaced too: the covered body row goes.
- A selection whose last block is an image-only paragraph, image pasted: the focus
  endpoint holds no caret, so the browser dispatches the event at the body and the
  editor-root fallback runs. The host hook is still offered the files, and the
  replacement lands. Both paste entry paths share one image branch; only the landing
  inside a block differs, because the root has no caret to insert at.

## User interactions

- One Ctrl+Z restores the whole selection and removes the markdown: the delete and the
  insertion are one undo entry, not two.
- Typing after the paste continues from the end of the inserted markdown.

## Edge cases

- The cross-block mode is cleared by the replacement, so the next gesture acts on fresh
  offsets rather than a range whose endpoints shifted by the inserted length.
- A multi-block selection made _while_ the import is still in progress keeps its text:
  the Markdown lands at the caret held when the paste fired, as the host answers the
  paste it was asked about.
- A paste over a cross-block selection lands over that selection even if another one is
  made, or the selection collapsed, while the import ran: the range is held when the paste
  fires. Pinned by `test/plugins/unit/whole-paste-rewrites.svelte.test.ts`.
- A write outside the range while the import ran moves the range with its bytes, and the
  Markdown lands over it there (`held-paste-follows-bytes.md`). A write inside the range
  leaves the Markdown nowhere to land, and the editor reports it on the `error` channel
  (`origin: 'clipboard'`) so the host can release the asset. Pinned in
  `whole-paste-rewrites.svelte.test.ts` too.
- The hook still decides first: an import that returns `null` for every image destroys
  nothing, since the selection is only replaced once there is markdown to insert. The
  rejection half of that guarantee shares the same code path and is pinned against a
  single-block caret in `image-paste.md`.

## Route parity

- The document produced by an image paste over a cross-block selection is
  byte-identical to pasting the same string as ordinary text over the same selection.
  That is what says the image branch _uses_ the cross-block route rather than
  placing anything itself.
