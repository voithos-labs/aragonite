# Feature: a plugin's wrap holds text in one block and keeps what is behind it

The `versions` harness plugin lists one `wrap({ open: '<alt>', close: '</alt><!--… -->' })`: some
words shown, other versions of them in the closing side. Below, `⟨` and `⟩` are its two sides. Seed
`versions`: block 0 `The ⟨big⟩ dog.`, 1 `⟨First⟩ words.`, 2 `It ⟨ended.⟩`, 3 `⟨Whole.⟩`,
4 `An ⟨⟩ empty one`, 5 to 8 an empty one alone in a paragraph, a heading, an item and a quote,
9 `Use <alt> in prose`.

## Happy paths

- In live mode both sides hide and the words show; a lone `<alt>` shows as it does without the plugin.
- Alt+. shows the next version, the caret stays inside at the end, and one undo brings the first back.
- The element says when the next letter lands inside, and an arrow at the edge changes that with
  the caret in place. So does End pressed where the caret already stands, and a table cell says the
  same. Miss-analysis: every row moved the caret, whose own event redraws the look, and none ran in
  a cell.

## The edge

- From outside, a letter typed at either edge lands outside; one more arrow press and it lands inside.
- The arrows cross the line `The big dog.` in two presses more than it has characters, either way.
- Home on a line that starts with one, then `# `, makes a heading in front of it.
- End on a line that ends with one, then a sentence: the sentence stays outside.
- ArrowLeft from the line below lands outside, and so does the line below joined on with Backspace.
- The same with an empty one at the line's end, by ArrowUp too; alone on its line it takes the letter.
  Miss-analysis: every arrival row ended in words.
- A click in the words' box lands inside; one past the line's end, outside.
- A click beside an empty one's mark lands on the side it hit. On a line that shows nothing else, a
  click anywhere lands inside, since the line reads as blank. Miss-analysis: the click row used only
  words, whose two sides are two places in the text, so no row had both sides at the caret, and it
  ran on no mark in WebKit, which finds no caret place in one.
- Enter in front, then a word: the word stays outside.
- Enter in the words leaves the wrap with the first half; Backspace after it joins the text and
  leaves the second half outside. Undo gives each step back.

## What a removal takes

- Backspace through the words leaves an empty one, which takes the next letter.
- Backspace once more marks it and takes nothing; the next takes it, and one undo brings it back.
  The same with Delete, and alone in a paragraph, a heading, an item and a quote.
- A letter typed at a marked one goes inside.
- Backspace in front of an empty one, or Delete past it, takes the character it faces and marks
  nothing.
- Delete at the closing side leaves the caret on the side it was on, so the next letter stays out or
  in. Miss-analysis: every delete row faced the wrap, and none typed after a Delete.
- A word delete that takes the words and the space beside them leaves an empty one.
- Exactly the words selected: Delete and a cut leave an empty one, a letter replaces the words.
- The words and a space selected: Delete takes the wrap.
- A line that is all one: a triple click then Delete takes it, a letter rewrites the words.
- A word cut out of one and pasted back gives the original bytes.

## Formatting

- Mod+B over exactly the words goes round the wrap, and again takes the bold off.
- Mod+B over a selection that crosses one edge changes nothing.

## Edge cases

- An empty one alone on a line shows no tags, holds the caret and takes a letter.

## Pinned below the browser

- `test/plugins/inline/wrap-ranges.property.test.ts`: what each range takes, any range over
  any wraps, Enter at each place, and code going inside.
- `test/plugins/inline/wrap.svelte.test.ts`: what reads as a wrap, and that a flood of
  openers scans in linear time.

Miss-analysis (a set's edges as a marker pair's): the pair's rows ruled that text typed at a side
joins it, so nothing asked what a writer going on after a wrapped sentence needs.
