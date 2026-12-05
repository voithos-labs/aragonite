# Feature: a selection that breaks a `:::` opening row unwraps the box

A `:::` container opens with a row (`:::tip Title`) and closes with a line of colons. A selection
removed from that row which leaves it fewer than three colons takes the rest of the row's syntax
and the closing line too: what is left of the title stands as a paragraph, a blank line, then the
body as ordinary blocks. Driven on `/test/plugins?seed=admonitions` in live and source mode, the
marker held by keys (live: ArrowUp from the body, Shift+Home; source: ArrowUp, Shift+ArrowRight
seven times). The shapes below hold theirs from a caret on the row, since a rule takes no caret.

Miss-analysis: every row over an opening row was a range that ran off it or a key at a caret, so
none removed a selection inside the row, and the closing line it left read as text.

## Happy paths

- `:::tip ` selected, then Backspace, Delete or Ctrl+X: `Title`, a blank line, `body`
- The same, then a letter: the letter starts the paragraph (`QTitle`), a blank line, `body`
- The same, then a paste of one line: as the letter, in live mode too. Miss-analysis: every paste row ran in source mode, where no clamp stands, so a live paste that kept the box beside a letter that unwraps it had no row
- The same, then Cut from the right-click menu: as Ctrl+X
- The same, dragged to the end of a paragraph below: the box unwraps as above and the paragraph
  ends in `:::tip `; one undo gives the box back. Miss-analysis (#848): the drop's cut was a
  write of its own that never read the row, and no row dragged a marker
- The same, then an IME composition: the committed text starts the paragraph
- In source mode, the colons selected by the selection API, then Backspace: as above (a live range from the row's first byte starts before the marker's span, where WebKit's own delete takes one character)
- The same marker, then Shift+Enter: the box goes before the key runs

## Edge cases

- An untitled row selected whole: `body` alone, no paragraph above it
- In source mode the titled row selected whole (Shift+End): `body` alone
- `X` pasted over the untitled row selected whole, in either mode: `X`, a blank line, `body`, no closing line (the paste once kept it)
- The inner box of a `::::note` over a `:::tip`: the inner box only unwraps, inside the note
- In a quote and in a list item: the paragraph, a blank line behind the markers, the body
- A generic `:::foo` box unwraps as a callout does
- A body that opens with a heading stays flush under the paragraph; one that opens with a rule gets a blank line, so the rule stays a rule
- One colon selected by keys: the box unwraps

## User interactions

- After the unwrap the caret stands at the start of `Title`, so a letter starts it
- `:::tip ` selected, `:` typed, then `::note `: each key lands where typed (`:Title`, then `:::note Title`), no character lost, two paragraphs and no box
- A cut, then Ctrl+V where it left the caret: the box back, byte for byte
- `:::tip ` pasted from outside the editor at the start of `Title`: two paragraphs, no box
- Undo after the unwrap gives the box back; redo unwraps it again

## Controls

- The name selected (`tip`), then Backspace: `::: Title`, the closing line kept, so a name typed next re-forms the box
- Backspace, a word delete (Ctrl+Backspace, Option+Backspace on macOS) or a soft keyboard's delete at a caret after the colons: today's bytes, the closing line kept. Miss-analysis: the row pressed Ctrl or Cmd with Backspace, a line delete on macOS, which unwraps the box since a line delete counts as a selection, and no scan read a word key's modifier
- In live mode the titled row selected whole: the title clears and `:::tip ` stays
- In live mode a paste over the title's whole text (End, then Shift+Home): `:::tip X`, the box kept
