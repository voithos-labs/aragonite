# Feature: Ctrl+C and Ctrl+X on a selected picture

Ctrl+C on a selected picture first writes what it always did: the picture's Markdown and the
editor's own entry, plus an `<img>` with the image's URL where the document writes an absolute
`http(s)` one. Where the engine then takes an async write (Chromium, WebView2, Safari), a second
write replaces that with the picture as a PNG, the same Markdown and an `<img>` marked
`data-aragonite-copy`. A refused or failed second write leaves the first. Ctrl+X writes the same and
removes the picture whatever the second write does.

## Happy paths

- Ctrl+C on a selected picture the page can read: the clipboard holds a PNG, the Markdown as
  `text/plain`, and an `<img>` marked `data-aragonite-copy` with a `data:` PNG; the document is
  unchanged
- Ctrl+X on it: the same clipboard, and the picture is gone from the document
- Pasted back into the editor with an `onPasteImage` hook installed: the exact Markdown lands and
  the hook is never asked, by Ctrl+V and by the menu's Paste alike (`menu-paste.md`)

## Edge cases

- A cropped picture: the PNG is the crop's window
- A 4 MP picture: still copies as a PNG
- An engine that refuses the second write: the Markdown and own entry stay, plus the `<img>` with
  the URL for a web picture, and no PNG
- A picture the page can't read (another origin, no CORS mode): no PNG; the `<img>` carries its URL
- A paste from another window, where no own entry is in memory: the mark alone makes it the
  Markdown, and the hook is never asked
