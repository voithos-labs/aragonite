# Feature: copying a wrap that hands other apps its words

The `versions` harness plugin's wrap has `copy: 'content'`: a copy gives other apps the words shown,
and the editor keeps the other versions beside them. Below, `⟨` and `⟩` are its two sides, and
`⟨big⟩ ` with its space is what each row takes.

## Happy paths

- Ctrl+X writes `big ` and nothing else as text, and Ctrl+V in another paragraph gives back `⟨big⟩ `
  byte for byte. Ctrl+V where it was cut gives the first document back.
- The menu's Cut, then the menu's Paste, does the same.
- Ctrl+X in one editor and Ctrl+V in a second one on the page gives the second one the whole wrap.
- The block menu's Copy of a quote writes its words; pasted, the quote is whole. Replace with
  clipboard takes the whole wrap too.
- Dragging the words and the space to another paragraph, or to the second editor, moves the wrap.

## Where a wrap can't stand

- Pasted between another wrap's words it comes in as its words. At the end of them, or in an empty one,
  it lands whole beside it.
- Pasted in a table cell, or put there by `insertMarkdown`, it is its words. So it is in a code block.
  Miss-analysis: every landing row was prose, so nothing asked a place that takes text as written.

## Edge cases

- Paste as plain text gives the words alone.
- After a reload Ctrl+V still gives the whole wrap, and the menu's Paste, which can't read the
  editor's own type, gives the words (Chromium: the other engines' store ends with the page).
- In a preview mode the text is the words, though the caret's block shows the tags. In source mode it
  is the bytes.
- A cut of only an empty wrap writes nothing and takes nothing.

## Pinned below the browser

- `test/plugins/inline/wrap-copy.test.ts`: the words for each shape of copy, what a paste trusts, and
  random copies that show no side and paste back whole.

Miss-analysis (the wrap's copy as its bytes): every copy row read the editor's own paste, so none asked
what an email gets.
