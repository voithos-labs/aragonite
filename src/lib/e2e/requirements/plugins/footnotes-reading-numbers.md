# Feature: a footnote's definition shows its number in reading mode

A reference reads as its number (`1`, `2`), so its definition shows the same number in reading mode, painted over its `[^label]` marker, and a reader can match the two. A definition nothing cites keeps its label. The marker's bytes stay in the page, so copying still gives the source, and the number is still the link back. The editing modes show the marker as the bytes a person edits. Seed `footnotes-ref`, a document loaded per row. Each row reads what the marker paints: the text its `::before` draws, plus its own text where that has any width.

Miss-analysis: every reading-mode footnote row read the reference's number or followed the marker's link, and none read the text the definition's marker showed.

## Happy paths

- Labels that are words, the definitions in another order than their references: each definition shows its reference's number (`[^where]` shows 2, `[^rock]` shows 1)
- Labels that are numbers, cited out of order: `[^2]` cited first shows 1, and `[^1]` shows 2
- A definition inside a quote shows its number
- The number takes its own width: the note's text starts right after `2: `, not where `[^where]: ` would end

## Edge cases

- A definition nothing cites shows its own label, and a label holding `"` and `\` shows exactly, cited (as its number) or not (as its label)
- In live mode, a reference typed earlier, then undone, then its paragraph moved with Alt+ArrowDown: after each, reading mode shows the numbers the references now have
- Switching reading to live and back: live shows the marker's bytes, reading the number

## User interactions

- A drag from the paragraph above into the definition's text, then Mod+C, copies the Markdown, the definition's `[^where]: ` marker included
- The way back: a click on the number, and Tab to it then Enter, each focus the first citation
- A key in a plain paragraph, with the definitions on screen, renders that paragraph alone and leaves every definition's drawing as it was; typing a reference changes them

## Error cases

- Every row ends with the editor's error channel empty
