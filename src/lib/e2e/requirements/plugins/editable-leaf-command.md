# Feature: a plugin text leaf's chords

The `%%` memo harness type is a plugin value's one-line block whose whole line is editable text.
It binds two chords to commands: `Mod+Shift+K` tags the memo (rewrites `%%` to `%%!` through
`editor.edit()`), and `Mod+Shift+J` throws. A memo's data is read from its bytes, so the tag
changes it by rewriting them. A command that throws is caught where commands run: the keypress
does nothing and reports one plugin error on the editor's event channel rather than an uncaught
page error. Driven by real keyboard input only.

## Happy paths

- The tag chord over the focused memo rewrites its bytes to the tagged form, its data reads
  tagged, and loading the source again keeps the tag. Miss-analysis: this scenario once asserted
  the old contract (the tag stayed out of the bytes), so the spec held the lost tag in place.

## User interactions

- Typing in the memo, then pressing the chord, then one undo: the typed text stays and only the
  tag goes, since the command is its own undo entry.
- Pressing the chord with the caret mid-text, then typing: the typed letter lands where the caret
  was, since the rewrite keeps the text before it. Miss-analysis: the rows read only the bytes, so
  a caret thrown to the block's start went unseen.
- A host binds Backspace on the memo to `memo/tag`, and a soft keyboard's Backspace (the input
  with no keydown) lands at the memo's start: the memo is tagged, as the key would tag it, since a
  delete at a block's edge runs what plain Backspace binds there. Miss-analysis: the edge rows ran
  in prose blocks only, so no row saw a plugin leaf's edge do nothing.

## Error cases

- A command that throws is caught: pressing its chord reports exactly one `error` event of origin
  `command` naming the command and the plugin, no uncaught `pageerror` fires, and the editor stays usable, so
  the next keystroke still commits
