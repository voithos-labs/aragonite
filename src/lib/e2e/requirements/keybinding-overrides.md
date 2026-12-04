# Feature: keybinding-override prop

The `keybindings` prop maps consumer chords onto the built-in command vocabulary,
per mounted editor. Overrides shadow or disable the built-in keymap without
mutating the global tables.

## Happy paths

- rebind a global default: `{chord:'Mod+Y', command:'history.undo'}` makes Mod+Y undo
- add a new chord: `{chord:'Mod+Alt+U', command:'history.undo'}` makes that chord undo

## Edge cases

- disable a default: `{chord:'Mod+Z', command:null}` makes Mod+Z no longer undo (the edit survives)
- clearing the prop restores the built-in default (proves overrides never mutate the global keymap)
- the undo/redo chords (Mod+Z / Mod+Y / Mod+Shift+Z) are themselves overridable even
  though they are intercepted at the input layer to suppress the browser's own history:
  the interception routes through the same override-aware dispatch
- a modified variant of an undo/redo chord (e.g. Mod+Alt+Y) is not swallowed as redo and
  reaches its own override (regression guard: a loose `key==='y'` check used to catch it)

## A delete at a block's edge follows Backspace

A word chord, Shift+Backspace or a soft keyboard's Backspace at a paragraph's start runs what plain
Backspace binds there:

- `Backspace` disabled everywhere, then each route at the start of `next` and a typed `x`: no
  merge, `xnext`
- `Backspace` disabled on paragraphs only: the same
- `Backspace` rebound to `heading.cycle` with level 1: each route makes `next` a heading
- Miss-analysis: a soft keyboard ran the merge by its id and the chords ran nothing, and no row
  pressed a delete at an edge with Backspace rebound

A binding on the delete chord itself wins over what the chord would do. `Shift+Backspace` or
`Alt+Backspace` rebound to `heading.cycle` with level 1, then that chord right after an image,
right after a replace decoration, or at a paragraph's start: the paragraph becomes a heading, and
nothing is taken or selected.

## Override scope

- a `kind:'heading'` override fires when a heading is focused but not on a paragraph

## Pinned below the browser

- a malformed chord (`'Ctrl+B'`) is dropped and does not bind bare B, in `test/schema/keybinding-overrides.test.ts`, which reads the override list on its own, with no editor
- a `kind:'listItem'` override disabling Tab, and a global disable of Tab, each stop the list indent as the key travels up to the container (the leaf never takes Tab inside a list), in `test/blocks/list/item-tab-keydown.test.ts`
  - Miss-analysis: every override row drove a leaf block, so none saw the list item's own key handler
- over a selection spanning blocks, a command key removes the selection and then runs where typed text would land, a heading key re-kinds each block it reaches instead, and the bindings decide which keys those are. These run against the mounted editor in `test/selection/cross-block/range-command-keys.test.ts`:
  - `Mod+1` disabled: nothing changes and the selection stays
  - `Enter` disabled: nothing's removed and the selection stays
  - the heading rebound to `Mod+Alt+1`: that chord makes both blocks headings
  - the split rebound to `Alt+Enter`: that chord removes the selection and splits
  - Miss-analysis: the cross-block command-key rows only pressed the default chords, where the literal keys and the keymap agree, so nothing saw a disabled key delete the selection or a rebound one do nothing
  - `Mod+1` disabled on paragraphs only: the paragraphs keep their kind and the selection stays
  - `Enter` disabled on paragraphs only: the same
  - a split bound to `Mod+J` on headings only, pressed over paragraphs: nothing happens and the selection stays
  - `Enter` disabled on paragraphs only, over a selection from a paragraph into a heading with the caret's end in the heading: nothing happens, since the selection would land in the paragraph, and the heading doesn't split under it either
  - Miss-analysis: every kind-scoped row pressed the key in a block of the landing's kind, so none saw the block holding focus run its own Enter under the live selection

## A disabled break key, real keys

Chromium and WebKit send a key's default as a break input once its keydown went unclaimed; that
input writes nothing. Every engine:

- `Enter` disabled, a selection from `fi|rst` to `sec|ond`, Enter: nothing changes and the selection stays
- `Shift+Enter` disabled, the same selection, Shift+Enter: the same
- `Enter` disabled on paragraphs only, a selection from `- o|ne` into `pa|ra`, and one from `fi|rst` into `## hea|ding`: the same
- `Enter` or `Shift+Enter` disabled, at a caret: nothing is written
- Miss-analysis: the disabled-Enter rows ran in jsdom, which fires no default input, so none saw
  Chromium's `insertParagraph` reach the range as a break
- `Enter` disabled and a host listener preventing it, Enter, then a soft keyboard's line break:
  the break is written, since a prevented key sends no default for it to stand for
- Miss-analysis: every row let the key's default arrive, so none left a key that sent none

## User interactions (real keys, every leaf dispatch surface)

- a rebound add-chord undoes an edit made in a paragraph (`TextEditableBlock`), a code block (`CodeBlock`) and a table cell (`TableCellBlock`)
- a rebound add-chord undoes an edit with the gap caret live between two blocks: no block holds
  focus and there is no kind to fall back on, so the gap's own global handler is the only path
  (miss-analysis: every case in this file drove an editable block, and every override case
  elsewhere re-pointed a chord the built-in table already owned, so four handlers could check
  the built-in table first and no test could tell)

## Notes

- Two simultaneous live editors is the literal isolation proof. Document-level chord
  containment (an outside Ctrl+F stealing focus, and a body-level undo reaching every
  instance) is now covered by `keybinding-multi-editor.spec.ts`. The "clear restores
  default" scenario here proves the single-instance non-global guarantee.
- The default command keys over a selection (Enter, Shift+Enter, Mod+digit) are driven by
  `clipboard/cross-block-destructive-keys.spec.ts`; the rebound and disabled ones are pinned in `range-command-keys.test.ts`.
