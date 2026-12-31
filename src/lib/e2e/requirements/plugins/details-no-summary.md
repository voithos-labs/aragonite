# Feature: A details block with no summary

`<details>` and `</details>` alone make a section, as they do on GitHub. Its title row stands for no
line of the document, and shows a dimmed "Details" until something is typed there.

## Happy paths

- `<details>`, Enter, `</details>` typed into an empty document forms a closed section on the last
  `>`, with nothing between the tags and with a line between them. The caret stands on the title
  row, since the body is folded, and a typed `x` writes `<summary>x</summary>`. Source and live
  mode alike
- the whole section typed without a stop, `<details>`, Enter, `</details>`, `Title`, Enter, `body`:
  the title holds `Title`, the body holds `body`, and the section is open. Source and live mode alike
- `<details open>`, Enter, `</details>` forms an open section with the caret in its body, and a
  typed `x` goes there with no summary line written. Source and live mode alike
- an empty title row shows "Details", dimmed, for a missing summary and for `<summary></summary>`,
  in live and reading mode, and the row is as tall as one with a title
- the word goes when a letter is typed over it, and comes back when the title is emptied
- the word goes as soon as an IME composes over it, before the text is committed (Chromium, which
  can drive one)

## Miss-analysis

- Every section a test typed or loaded had a `<summary>` line, so none read one without, and no
  test looked at an empty summary row, whose word had stopped painting.
