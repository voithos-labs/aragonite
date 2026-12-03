# Feature: A key over a range across blocks does what it does inside one block

Over a range across blocks every key moves the end, or collapses and moves the caret, as the same
key does over a range inside one block, from the same place: Shift+Left and Right a character, the
word keys a word, Shift+Up and Down a line at the kept column, plain Up and Down a line from the
moving end. A block's edge is one stop, so the end crosses to the neighbour only from there. The
expected result is what the browser does over the same lines as one paragraph. Document `one`,
`two words`, `three` as three paragraphs, anchor at `on|e` unless a row says upward (anchor at `thr|ee`).

## Happy paths

- End mid-text at `two |words`: Shift+Left `two| words`, Shift+Right `two w|ords`, Shift+Up
  `one|`, Shift+Down `thre|e`, the word keys `|two` and `words|`; plain Up puts the caret at
  `one|`, plain Down at `thre|e`.
  - Miss-analysis (#859): the keyboard rows pressed each key once from a block's edge, where the
    block-at-a-time move and the caret's stop agree, so none saw the end skip text.
- End at a block's start `|two`: Shift+Right `t|wo`, the word key `two |`, Shift+End `words|`;
  plain Up `|one`, plain Down `|three`.
- End at a block's end `words|`: Shift+Left `word|s`, Shift+Up `one|`, Shift+Down `three|`, the
  word key back `|words`.

## Edge cases

- End at the last block's start `|three`: Shift+Right `t|hree`, Shift+Down and the word key
  `three|`, Shift+End `three|`; plain Up `|two words`; plain Down opens a paragraph below
  `three` with the caret in it, as a caret's Down on the last line does.
- End at the document's end: Shift+Left `thre|e`, Shift+Up `two w|ords`, the word key back
  `|three`; plain Up `two w|ords`; plain Down opens a paragraph below.
- A range made upward, end at `two |words`: Shift+Left `two| words`, Shift+Right `two w|ords`,
  Shift+Up `one|`; Shift+Down past the anchor leaves `thr[e]e` selected inside `three`; plain Down
  `thre|e`.
- A range made upward to the document's start: Shift+Right `o|ne`, the word key `one|`; plain Up
  leaves the caret at `|one`, as a caret's Up on the first line does; plain Down `|two words`.
- A range made upward, end at `o|ne`: plain Up leaves the caret at `o|ne`.
- An end on a rule: Shift+Right takes the rule whole, a second press reaches `|three`.
- A rule held whole: Shift+Home and Shift+End keep it held, and a typed letter replaces it.
- A range into a code block: the end and a collapse stay in the body, never on the opening fence,
  so a typed letter lands in the body.
- A caret's Shift+Right at the end of the block above a code block ends at the body's start; its
  Shift+Left at the start of the block below ends at the body's end.
- A range onto a closed details' summary `|sum`: Shift+Right `s|um`, Shift+End `sum|`.
