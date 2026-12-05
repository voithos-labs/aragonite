# Feature: a paste on a `:::` opening row

A `:::` container's opening row holds its colons, its name and its title on one line. A paste with the caret on the colons or the name lands at the title's start, never inside the name (`docs/design/plugin-contract.md` § Editable chrome). A paste over a selection inside the row is an edit to the row's bytes, as typing the same text over it is. In source mode the same holds on any block's own syntax: a selection there, or one line of text at its first byte, writes what typing it does. Driven on `/test/plugins?seed=admonitions` with Ctrl+V; each row types a letter after the paste and undoes the paste in one step.

Miss-analysis (#864): the title rows pasted only at the title's start or inside the title, where the place was already text, so no row put the caret or a selection on the row's colons or name, or on any block's own syntax in source mode.

## Happy paths

- source, the caret inside the name of `:::tip Title`, paste `X`: `:::tip XTitle`, the next letter after the `X`
- source, the caret before the colons, paste `X`: `:::tip XTitle`
- live, the caret walked into the name by ArrowLeft from the title's start, paste `X`: `:::tip XTitle`
- source, `ip` of `:::tip Title` selected, paste `X`: `:::tX Title`, the box renamed, the next letter after the `X`
- source, the name and its gap selected, paste `X`: `:::XTitle`
- live, `ip` selected by Shift+ArrowLeft from the name's end, paste `X`: `:::tX Title`, as a key over it writes, the next letter after the `X`
- live, the whole title selected by Shift+Home, paste `X`: `:::tip X`, the name kept

## Edge cases

- source, the caret inside an untitled `:::tip`'s name, paste `X`: `:::tip X`
- source, a CRLF document, the caret inside the name: `:::tip XTitle`, its line endings kept
- source, `one`, a line break and `two` pasted inside the name: `:::tip one twoTitle`, one line
- source, `one`, a line break and `two` pasted over `ip`: `:::tone two Title`, one line
- source, a URL pasted over `ip`: `:::thttps://example.com Title`, text and no link
- source, `ip` of a box in a quote selected, paste `X`: `> :::tX Title`, the quote kept
- source, the last colon and the `t` selected, paste `X`: `XTitle`, a blank line, `body`: the box unwrapped, as a key over the same selection does
- source, the `e` of a leaf directive `::leaf` selected, paste `X`: `::lXaf`
- source, the first `#` of `## head` selected, paste `X`: `X# head`, as typing it does
- source, the caret before `## head`'s `#`, paste `X`: `X## head`, as typing it does

## Regressions

- live, `ip` pasted over, then a letter: the letter went in at the title's start (`:::tX ZTitle`). The paste rewrote the row, so nothing held focus when its caret went down, and the row read as hiding its name. Miss-analysis: the live row checked the bytes and undo but typed no letter after the paste.

## User interactions

- a caret placed by the editor's selection call, live mode's then moved by real arrows, a selection then made by Shift+ArrowRight; the paste by Ctrl+V; the letter and both undos by real keys

## Error cases

- zero `[invariant:…]` console fires across every scenario (automatic via the shared e2e fixture)
