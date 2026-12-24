# Feature: a selected image and the host's keys

An image selected whole keeps every key the browser could apply to the DOM under it, since that edit would land behind the syntax tree. A key with no editing default goes on to the host page, and `claimsChord` says the same for every key (`claims-chord-parity-surfaces.test.ts`).

## Happy paths

- F5 at a selected image: the keydown is not prevented, so the browser can reload; the image stays selected and the source is unchanged (regression: every key the image did not handle was prevented, F5, Shift+F10 and ContextMenu included; miss-analysis: the claims parity table held the selected image to the keyless row only, so nothing compared what it prevented with what `claimsChord` answered)
- ContextMenu at a selected image: the same
- Alt+ArrowUp and Alt+ArrowDown at a selected image move its block one place, as they do with the caret in its text, and the opposite key puts it back (miss-analysis: every modified arrow but a sideways one was kept, and no row pressed the block move with an image selected, only with a caret beside it)

## Edge cases

- A letter at a selected image still replaces it (`Before\n\nx\n\nAfter\n`), with its keydown prevented
- Backspace at a selected image still removes it (`Before\n\n\nAfter\n`), with its keydown prevented
- Alt+ArrowUp at a selected image in a list moves its item, and a letter typed next lands past the image, never before it
- Alt+ArrowUp at a selected image with no block above it: nothing moves and the image stays selected
