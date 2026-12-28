# Feature: the opening line of a `:::` type with one name, in live mode

A `:::note` line shows its name while the caret is on it, since that is where a person types another.
A type with one name (`:::carousel`, `:::strip`) has no other to type, so in live mode its line keeps
its title look with the caret in it, title or none. Driven on `/test/plugins?seed=carousel` (and
`seed=strip`): `Before`, the box holding one picture, `After`.

## Happy paths

- `:::carousel Trip` and `:::strip Trip`, clicked into and reached by ArrowDown: the line reads `Trip`, its name painting nothing
- `:::carousel` and `:::strip` with no title: the same, the line blank; a carousel's hint "Title" stands until a letter is typed
- `:::note Trip` and an unclaimed `:::foo Trip`, the caret in the line: the name shows, as before
- Preview-block, preview-inline and source mode: a one-name line shows its name at the caret, as before

## User interactions

Each leaves the box a carousel, its body as it stood, and undo puts the document back:

- A letter at the title's start, and at its end: it goes in the title
- Backspace at the title's start: nothing is written
- The title deleted a letter at a time, then `x`: `:::carousel x`
- The title selected by Shift+End, or by Mod+A, and typed over
- Delete along the title and once past its end: the title goes, the name and the body stay (that last press selects the first picture)
- A letter or a dash in an untitled line: it starts the title (`:::carousel x`)
- Backspace twice in an untitled line, then `x`: the name stays and `x` starts the title
- A composition in an untitled line: the committed text starts the title
- A press on an untitled line: the caret rests past the name
- ArrowLeft at the title's start, title or none: the end of the line above

## Miss-analysis

- A carousel's title jumped right by `:::carousel ` at every click, showing syntax live mode hides everywhere else; the opening-line rows ran on `:::tip`, whose name is there to change, and none asked it of a type with one
