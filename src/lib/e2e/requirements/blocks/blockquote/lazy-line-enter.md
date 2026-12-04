# Feature: Enter before a lazy line in a quote

A lazy line continues a quote's paragraph with no `>` of its own. Enter at the end of the line
above it ends that paragraph, so the lazy line stops continuing anything and reads as a paragraph
after the quote. Its bytes stay as they are. The caret goes to its start, as it does when the line
carries its `> `.

## Happy paths

- `> text`, `lazy`: Enter after `text`, then `q`, gives `> text`, `>`, `qlazy`, in live and source
  mode. Miss-analysis: every Enter row in a quote had its next line prefixed, so none asked for a
  caret in a line the quote's re-read moved out, and the caret fell to the quote's first byte
- `> > text`, `> lazy` two quotes deep: the same Enter and `q` give `> > text`, `> >`, `> qlazy`

## Edge cases

- The same line carrying its `> ` stays in the quote, and `q` lands at its start
