# Feature: an ATX heading's closing run on screen

An ATX heading may end in a closing run of `#`s after a space or tab (GFM §4.2): `# Hi #` is the
heading `Hi`. The page draws the run as a marker after the text, the way it draws the opening `#`:
source mode shows it dimmed, and live mode hides it, so the caret stops at the end of the text.
The run stays on the heading when you break, paste or type inside the text. Where the markers
hide, an edit that takes the hidden `# ` takes the run too; where they show, the run stays unless
the selection covered it. Driven on `/test/editor` with `?presentationMode=`
and real keys.

Miss-analysis: the heading's text ran to the line's end, so the run was drawn as heading text and
every scenario typed headings without one (GH #568).

## Happy paths

- source mode shows `# Hi #` whole; live mode shows `Hi`
- live mode: End then a typed key writes before the run (`# Hix #`)

## Edge cases

- live mode: End then Backspace takes the text's last character and keeps the run (`# H #`)
- live mode: a space typed at the text's end stays text, so the next key follows it
  (`# Hi x #`)
- live mode: typing ` #` after the text makes a closing run, and the next key turns it back into
  text (`# Hi #t`)
- live mode: Backspace over the text's last character leaves the empty paragraph a heading with
  no closing run leaves, and so does a setext heading; the next key writes a plain paragraph
- live mode: selecting the whole text and pressing Backspace leaves an empty paragraph too
- live mode: Shift+Enter inside the text splits the heading as Enter does, the run staying on the
  heading (`# H #` over `wi`); a heading's one line holds no hard break
- live mode: pasting two paragraphs at the text's end joins the first to the heading's text and
  keeps the run on the heading (`# Hiabc #`, then `def`), and a setext heading keeps its
  underline the same way (`Hiabc`, `===`, then `def`)

Miss-analysis for the last four: the Backspace case deleted one of two characters, so the text
never emptied, and no scenario broke or pasted into a heading with structure past its text.

- live mode: Shift+Enter at the text's end, then a key, opens a paragraph under the heading as
  Enter does (`# Hi #`, then `w`); a setext heading and a plain paragraph still take a hard break
  (`Hi\` over `w`), the caret starting the new line first
- preview-block: Shift+Enter at the text's end leaves the run on the heading's line

Miss-analysis for the last two: the break at the text's end was only tried on blocks with
nothing past their text, so no scenario saw the run drawn, and then written, on the new line.

- preview-block: after Shift+Enter at the text's end, a key starts the paragraph below
  (`# Hi #`, then `w`), and in a heading saved as `# Hi\ #` a key typed between the shown run's
  space and its `#` lands there (`# Hi\ x#`)

Miss-analysis for the Shift+Enter rows: they pinned where a heading's break put the run, and no
row asked whether a heading's one line can hold a hard break at all (it can't).

Miss-analysis: every preview-block scenario left the caret where Shift+Enter put it, so none
typed with the caret inside a run the page shows.

- live mode, inside a list item: Backspace over the text's last character leaves an empty
  paragraph, as it does at the top level (`- `), and the next key writes a plain paragraph
  (`- k`); the item's marker sits outside the heading's line, so nothing keeps the hidden `#`s
- live mode: End in an empty heading with a closing run (`#  #`), then a key: the focused heading
  paints both markers, so the key goes past the run (`#  #k`), as in source mode
- live mode: selecting the whole text and typing a space leaves a paragraph holding the space,
  the way a heading with no run does; the run goes with the `#` (` x` after the next key), and
  the caret stays after the space whether or not the browser kept the hidden `#`, inside a list
  item and a quote too (`-  x`, `>  x`)

Miss-analysis for the last three: the emptying scenarios ran at the top level only, where the
browser drops the `#` span, so no scenario kept the markers of an empty heading or replaced the
whole text with a key.

Miss-analysis for the caret after the space: Firefox keeps the hidden `#`, so the read dropped two
bytes the caret still counted; the merge gate ran Chromium only, where the browser drops the `#`.

- source mode: selecting `# Hi` and typing `x` keeps the run the selection left (`x #`, a
  paragraph), inside a list item too (`- x #`)
- source, preview-block and preview-inline: selecting the `# ` and pressing Backspace keeps the
  shown run (`Hi #`)

Miss-analysis for the last two: the emptied-read rows drew the typed key as its own node, never
inside the run's span where the browser writes it, and the dropped-marker scenarios ran with the
markers hidden only, so none deleted a shown `# ` on its own.

- live mode: two spaces typed into an empty heading stay in it (`#   `); only blank text typed
  over the text empties the heading

Miss-analysis: the blank-text row replaced the text with a space, and no scenario typed a space
into a heading that was already empty.

- live mode: the whole text selected with Ctrl+A or with End then Shift+Home, then a key or a
  paste of `x`, keeps the heading (`# x #`); a cut or Backspace leaves an empty paragraph either
  way, and Enter leaves two with the caret in the second

Miss-analysis: the whole-text rows selected one way and wrote one way, so none saw a paste over
Ctrl+A take the `#` while a key kept it, or a cut over Shift+Home keep an empty heading.

## User interactions

- a placed caret, then End, Backspace, Shift+Home, Shift+Enter, a paste and typed keys

## Error cases

- zero `[invariant:…]` console fires across every scenario (automatic via the shared e2e fixture)

Miss-analysis (real Firefox): the emptying scenarios ran on Chromium alone, whose delete drops the
hidden `#` span; Firefox keeps it, and the read took whatever the browser left.
