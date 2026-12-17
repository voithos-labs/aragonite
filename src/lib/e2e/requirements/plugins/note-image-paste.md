# Feature: the plugins page's image hook

`/test/plugins?imagePaste=on` gives the editor the harness's `onPasteImage`, the same hook
`/test/editor?imagePaste=on` installs, so a picture can be pasted into a plugin's container.

## Happy paths

- A PNG pasted at the end of a `:::note` body's text: the hook is called once with the file, its
  Markdown lands at the caret inside the box, the picture shows, and one undo takes it back

## Miss-analysis

- Only the editor page took the hook, so no spec could paste a picture into a plugin's container.
