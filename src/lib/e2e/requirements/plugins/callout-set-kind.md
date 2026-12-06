# Feature: a plugin block type's chords, the callout's name

The `:::callout` harness type (a plugin value on `colonLines`) binds two chords, each a command
that writes a name into the opening line through `editor.edit().data(...)`. It is the end-to-end
proof for a block type's chords: a real keypress on a block inside the box reaches the container
type's chords, runs the command on the box, and writes the new name as one edit. The checks read
the tree and the source through `window.__test`, never visuals.

The bound chords are `Mod+7` (`callout`) and `Mod+8` (`aside`). The obvious `Mod+Shift+1/2` does
not work, because the browser turns a Shift-held digit's key into its symbol (`'1'` becomes
`'!'`); the Shift-free `Mod+7/8` sit past the `Mod+0–6` heading range.

## Happy paths

- chord from body sets the name: with the caret in the callout's body paragraph, `Mod+8`
  rewrites the opener to `:::aside` and the source round-trips stable
- the other chord runs its own command: on a `:::aside` callout, `Mod+7` sets it back to
  `:::callout`

## Edge cases

- exactly one edit event: the name change fires a single `replaceBlock` op, the draft's write,
  and nothing else (no split, no second write)
- undo restores the prior name: after `Mod+8` sets `:::aside`, one `Ctrl+Z` returns the source
  to `:::callout`

## User interactions

- click or focus the callout body, then press `Mod+8`: a real keypress on the body leaf reaches
  the container's chord and commits the name, asserted against the source
- focus the opener line (child 0), then press `Mod+8`: the chord fires from the title row too, so
  both editable areas inside the callout reach it
- `Ctrl+Z` is a real keystroke; the restored source is asserted, not the DOM
