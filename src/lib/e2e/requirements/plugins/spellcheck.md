# Feature: spell check

The spellcheck package (`@voithos-labs/aragonite-spellcheck`) on `/test/editor?spell=on`, which
keeps added words in localStorage, or `?spell=bare`, which keeps none. A misspelled word in prose
gets a red wave, and its Spelling rows (the suggestions, then "Add to dictionary" where the host
keeps words) show in the right-click menu, in the selection toolbar, and on a hover card. A word a
user added gets one row there instead, "Remove from dictionary", where the host can forget words.

## The spelling rows

- lead the right-click menu with a divider: right-clicking a misspelled word puts its suggestions
  first, a divider after them, the clipboard rows below; picking one rewrites that word alone, and
  one Ctrl+Z puts it back
- offer Add to dictionary only where the host keeps words, and it settles the word: with a store
  the row takes the wave off the word and the next right-click offers no suggestions for it,
  writing nothing; with no store the suggestions show and the row doesn't
- offer Remove from dictionary over a word a user added, and it takes the word back: after Add to
  dictionary on `tset`, a right-click leads with "Remove from dictionary" alone, a divider after
  it; picking it brings the wave back and the suggestions with it, takes the word out of storage
  and writes nothing; a word never added shows no such row, on `?spell=on` or `?spell=bare`
- give a selection of exactly an added word the toolbar's Spelling row, whose flyout takes it back:
  `tset` added and then selected shows "Spelling", its flyout "Remove from dictionary", and picking
  it brings the wave back
- give a selection of exactly the word a Spelling row in the toolbar, whose flyout rewrites it:
  three of the word's four letters selected show no row; all four show "Spelling", and a pick in
  its flyout rewrites the word
- answer the keyboard, and Escape closes them writing nothing: Escape closes the menu with the bytes
  as they were; ArrowDown then Enter picks the second suggestion
- rewrite the word behind live mode's hidden markers: `**tset**` in live mode becomes `**test**`
- keep a CRLF document's line endings around the word: only the word's bytes change
- rewrite a word in a table cell: the cell's word, selected, gets the toolbar's Spelling row (a
  right-click in a cell opens the table's own menu), and a pick rewrites it in place

## The waves and the hover card

- a misspelled word gets a wave, a right one and code none, and the browser checker is off: two
  misspelled words in a paragraph show two waves and the same word in a code fence none; the
  paragraph carries `spellcheck="false"` while the plugin runs
- resting the pointer on the word opens its rows alone, leaving both closes them, and a pick
  rewrites it: the hover card shows the suggestions without the clipboard rows; the pointer moving
  onto the card and then off both closes it; a pick rewrites the word (its 400 ms rest, its 300 ms
  grace, the two options that replace them and a pointer passing over opening nothing are the hover
  unit's rows)
- a right-click menu ends the rest, so Escape leaves no card under the pointer: right-click the
  word, press Escape, keep the pointer still past the rest, and no menu shows. Miss-analysis: the
  one Escape row checked the instant the menu closed, which an 800 ms rest always outlasted; the
  400 ms rest opened the card under it in Firefox on CI
- the keyboard opens the rows from the caret, its keys pick, and Escape closes them: with
  `decorations.activateAtCaret` bound to a chord, the chord in the word opens its suggestions
  alone; Escape closes them, writing nothing; the chord again, then ArrowDown and Enter, writes
  the second suggestion
- the chord over a card the pointer opened hands that card the keys: rest in the word until the
  card shows, press the chord, then ArrowDown and Enter: the second suggestion, from the same card
- a card the pointer opened leaves the caret's keys to the caret: click in `tset` and rest until
  the card shows; Enter breaks the line where the click left the caret, ArrowDown moves the caret
  to the next line with the bytes unchanged, and ArrowDown then Enter breaks that line, leaving the
  word as it was. Miss-analysis: no row pressed a key while a card the pointer opened showed: every
  key row opened its menu by right-click or the chord, and the header row that met it never
  checked its arrow run landed
- Escape closes a card the pointer opened and goes no further: the bytes and the caret stay, and
  neither the editor's root nor the document hears the key
- the word being typed stays plain until the caret leaves it: the space after the word brings its
  wave
