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
- End at a block's start `|two`: Shift+Right `t|wo`, the word key `two |` (`two| words` on macOS,
  where a word step stops at the word's end), Shift+End `words|`; plain Up `|one`, plain Down
  `|three`.
  - Miss-analysis: the row held the Windows word stop, and only the macOS nightly reads the Mac one.
- End at a block's end `words|`: Shift+Left `word|s`, Shift+Up `one|`, Shift+Down `three|`, the
  word key back `|words`.

- A run of Shift+Down from a caret, past a short line: from the second press the end takes the
  positions a run of the caret's Down takes from the same place, at the kept column.
  - Miss-analysis: every row pressed one key from a range set up by the bridge, so no row ran a
    vertical key twice, and none had the selection toolbar sitting on the line the next key aims at.
- Shift+Down from the end of a paragraph's short first line steps onto its next line at the kept
  column, where the browser goes over the same text as one paragraph.
- Shift+Up back into the anchor's block, at the end of a line shorter than the column, then
  Shift+Down: the end lands where the caret's Up from the starting place landed.
- A wrapped paragraph's first line: Shift+Down and plain Down stay in it, on its next line, where
  the browser goes over the same text as one paragraph.

## Edge cases

- End at the last block's start `|three`: Shift+Right `t|hree`, Shift+Down and the word key
  `three|`, Shift+End `three|`; plain Up `|two words`; plain Down opens a paragraph below
  `three` with the caret in it, as a caret's Down on the last line does.
- End at the document's end: Shift+Left `thre|e`, Shift+Up `two w|ords`, the word key back
  `|three`; plain Up `two w|ords`; plain Down opens a paragraph below.
  - A column within a pixel of the midpoint between two offsets may land on either. Miss-analysis:
    on macOS `three|` sits 0.4px from the midpoint of `two |` and `two w|`, and the twin and the
    editor broke the tie apart.
- A range made upward, end at `two |words`: Shift+Left `two| words`, Shift+Right `two w|ords`,
  Shift+Up `one|`; Shift+Down past the anchor leaves `thr[e]e` selected inside `three`; plain Down
  `thre|e`.
  - Shift+Down skips on macOS, where a line or word key stops the end at the anchor rather than
    cross it (the twin collapses to `thr|ee`), and the editor crosses it, a rare shape kept as is.
- A range made upward to the document's start: Shift+Right `o|ne`, the word key `one|`; plain Up
  leaves the caret at `|one`, as a caret's Up on the first line does; plain Down `|two words`.
- A range made upward, end at `o|ne`: plain Up leaves the caret at `o|ne`.
- An end on a rule: Shift+Right takes the rule whole, a second press reaches `|three`.
- A line key onto a rule stops at its start: Shift+Up from `thr|ee` takes the rule whole (as for
  a diagram), Shift+Down from `on|e` leaves it standing and the next press reaches `three` where
  the caret's Down does.
- A rule held whole: Shift+Home and Shift+End keep it held, and a typed letter replaces it.
- A range into a code block: the end and a collapse stay in the body, never on the opening fence,
  so a typed letter lands in the body.
- Shift+Down and Shift+Up through a code block in source mode: on the body's lines the end takes
  the caret's positions at the kept column; past the body's edge line it leaves the block, never
  resting on a fence.
- An end on a table's row: plain Down collapses to the range's end, as before (a table steps by
  cell and row).
- A caret's Shift+Right at the end of the block above a code block ends at the body's start; its
  Shift+Left at the start of the block below ends at the body's end.
- A range onto a closed details' summary `|sum`: Shift+Right `s|um`, Shift+End `sum|`.
