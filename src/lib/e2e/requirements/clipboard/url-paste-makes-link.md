# Clipboard: a URL pasted over selected text makes a link

A paste whose clipboard text is one URL with an allowed link scheme (whitespace around it aside, so
a trailing line break from a terminal or an address bar still counts), over a non-empty selection
inside one block's inline text, writes `[selected text](url)`, the trimmed URL as its
destination. The selected bytes go inside the brackets as they were. The caret lands after the
link, so the next letter follows it, and one undo puts the text back. Every row runs in live and
source mode.

Where the paste declines, it is the plain paste it always was, its bytes exactly as before (a
trailing line break included): over a range the link card would refuse (formatted text, a code
span, another link), across blocks, at an empty selection, with more than the URL on the
clipboard, with a blocked scheme, in text that isn't inline Markdown (a code body, a callout's
title row), and as Paste as plain text.

## Happy paths

- a word selected in a paragraph, a heading, a list item, a quote, a table cell and a callout body:
  the word links; `Q` typed next lands after the link; undo restores the word
- a CRLF document: the link is written and the CRLF endings stay
- `a\*b c` selected whole: `[a\*b c](url)`, the escape kept
- a word double-clicked, or its line triple-clicked: what the clicks selected links

## Edge cases

- a clipboard of the URL and a line break: the link, its destination without the break
- a URL copied in the editor (Ctrl+C), pasted over a word elsewhere: the word links
- a selection across a paragraph's soft line break: the link holds the line break, as the link
  card writes it
- a word selected with the space after it, as a Windows double-click selects it: only the word
  links, the space stays after the link, and the next letter types after the space.
  Miss-analysis: every row selected the word exactly, and Playwright's double-click takes no space

## Error cases

- a selection holding `**bold**`: the plain paste
- the same, with the URL and a line break on the clipboard: the plain paste's bytes, the line
  break included
- a word in a code body: the plain paste
- a callout's title: the plain paste
- `see https://…` on the clipboard: the plain paste
- a `javascript:` URL: the plain paste
- an empty selection: the URL goes in as text
- a selection of spaces alone: the URL goes in as text over them
- a selection across two paragraphs: the plain paste
- Paste as plain text over a word: the URL as text
