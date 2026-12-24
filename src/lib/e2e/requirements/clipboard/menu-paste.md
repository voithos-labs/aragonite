# Feature: a menu's Paste is Ctrl+V's paste

The prose menu's Paste, a table cell's Paste and a finger's toolbar Paste read the clipboard once
and hand the read to the same paste Ctrl+V reaches. So the same clipboard lands the same bytes, and
a picture goes to the host's `onPasteImage` either way. Each row runs Ctrl+V first, then the menu,
with the same clipboard at the same caret. macOS selects the word under a right-click, so there
both pastes go over that word.

## Happy paths

- A picture alone on a host that imports pictures, caret mid-paragraph, from the prose menu: the
  host's Markdown lands at the caret, one import asked, as Ctrl+V lands it
- The same from a table cell's menu
- The same from a finger's selection toolbar over a word: the Markdown replaces the word
  - Skipped on Firefox and WebKit: no double tap selects the word there (`skipUnlessSupported`)
- Text alone, empty text and CRLF text: the menu lands what Ctrl+V lands, and asks no import

## Edge cases

- A picture with text and HTML beside it (what an office app copies): the picture is imported and
  the text is not pasted, as with Ctrl+V
- A picture on a host with no `onPasteImage`: the text beside it lands, and a picture alone lands
  nothing, as with Ctrl+V
- The editor's own copy of a picture pastes its Markdown and asks no import
  - Chromium only: the real copy of a real PNG needs the system clipboard
- The editor's own copy of a range across list items pastes what Ctrl+V pastes
- Paste as plain text with a picture and text on the clipboard: the text lands escaped, no import
- Replace with clipboard on a block, with a picture and text on the clipboard: the block becomes
  the text, no import
- A slow import, with the caret moved to another spot before the host answers: the Markdown lands
  where the paste was made, from the menu as from Ctrl+V

## Error cases

- A refused read: one read asked, nothing written, the place let go, nothing thrown
- A browser with no `navigator.clipboard.read`: the menu reads the text alone and pastes it

## Miss-analysis

- The menus' Paste did nothing with a picture on the clipboard: they read `readText` and pasted the
  text past the picture route. The menu rows all seeded text, and the picture rows all pressed
  Ctrl+V, so no row put a picture in front of a menu.
- The copied range was one item long in every engine: Shift+Down from an item's start stops at its
  end. Chromium passed because its clipboard wait took a promise for a yes and never waited.
- The rows at a caret expected the right-click to keep it, and macOS selects the word instead. They
  merged on Linux and Windows runs; only the macOS suite opens a menu there.
