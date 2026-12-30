# Feature: A details block with no summary

`<details>` and `</details>` alone make a section, as they do on GitHub. Its title row stands for no
line of the document until something is typed there.

## Happy paths

- `<details>`, Enter, `</details>` typed into an empty document forms a closed section on the last
  `>`, with nothing between the tags and with a line between them. The caret stands on the title
  row, since the body is folded, and a typed `x` writes `<summary>x</summary>`. Source and live
  mode alike
- `<details open>`, Enter, `</details>` forms an open section with the caret in its body, and a
  typed `x` goes there with no summary line written. Source and live mode alike

## Miss-analysis

- Every section a test typed or loaded had a `<summary>` line, so none read one without.
