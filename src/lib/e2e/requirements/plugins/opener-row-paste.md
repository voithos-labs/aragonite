# Feature: a paste on a `:::` opening row

A `:::` container's opening row holds its colons, its name and its title on one line. A paste with the caret on the colons or the name lands at the title's start, never inside the name (`docs/design/plugin-contract.md` § Editable chrome). A paste over a selection inside the row is an edit to the row's bytes, as typing the same text over it is. Driven on `/test/plugins?seed=admonitions` with Ctrl+V; each row types a letter after the paste and undoes the paste in one step.

Miss-analysis (#864): the title rows pasted only at the title's start or inside the title, where the place was already text, so no row put the caret or a selection on the row's colons or name.

## Happy paths

- source, the caret inside the name of `:::tip Title`, paste `X`: `:::tip XTitle`, the next letter after the `X`
- source, the caret before the colons, paste `X`: `:::tip XTitle`
- live, the caret walked into the name by ArrowLeft from the title's start, paste `X`: `:::tip XTitle`

## Edge cases

- source, the caret inside an untitled `:::tip`'s name, paste `X`: `:::tip X`
- source, a CRLF document, the caret inside the name: `:::tip XTitle`, its line endings kept
- source, `one`, a line break and `two` pasted inside the name: `:::tip one twoTitle`, one line

## User interactions

- a caret placed by the editor's selection call, live mode's then moved by real arrows; the paste by Ctrl+V; the letter and both undos by real keys

## Error cases

- zero `[invariant:…]` console fires across every scenario (automatic via the shared e2e fixture)
