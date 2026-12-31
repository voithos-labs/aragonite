# Plugin API Reference

Every export of `@voithos-labs/aragonite/plugin`, `/plugin/grammar` and `/svelte`, grouped by job, so you can find a name and what it does without reading the package's entry module. Nobody reads this page top to bottom; Ctrl+F your way to the name you're after. The recipes behind the names live in the [plugin guide](plugin-guide.md), and most groups link to their section there.

## API reference

`/svelte` is where everything with Svelte's types in it lives, so a plugin written in Svelte imports from both and one written without it never touches `/svelte`. Its rows and entries below are tagged _(from `/svelte`)_. It also holds `Editor` and `EditorProps`, the component a Svelte app mounts, which the [consumer guide](consumer-guide.md) covers.

Two words recur in every table, so here they are once:

- A **block type** (a **kind**, in the editor's own names) is what a block is. Paragraph is one, fenced code is one, your plugin's block is about to be one.
- A **leaf** is a block with no child blocks; a **container** holds other blocks.

A group tagged _(pre-freeze / unstable)_ may still change shape until the freeze at the public release, and so may a single row or entry tagged the same way inside an untagged group. In an untagged group the model is settled (a plugin is a value, each editor reads its own list, every position is a document byte), but the exact call shapes still freeze with everything else at the public release.

Each group is a table with a row per export. An export that takes more than a sentence or two to explain also gets an entry under its group's table (its signature, what it's for, its fields, the common case, usually a snippet), and its row links down to it.

The groups, in page order:

| Group | What it covers |
| --- | --- |
| [The plugin unit](#the-plugin-unit) | Packaging your extension, its block types and inline constructs, and the `Editor` each mounted editor hands it |
| [Drawing with a component](#drawing-with-a-component) | A block type's `draw` from a Svelte, React or Vue component |
| [Container lines](#container-lines) | How a container's lines look, so the editor reads and writes them, `:::name` boxes included |
| [Code-block languages](#code-block-languages) | What highlights fenced code |
| [Plugin views](#plugin-views) | What an inline widget, a painted widget and a menu row are drawn with |
| [Commands and keybindings](#commands-and-keybindings) | Keyboard shortcuts and commands, per block type or editor-wide |
| [Paste rewrites](#paste-rewrites) | Rewriting a paste before it lands |
| [Paint](#paint) | View-only marks, widgets and classes over content your plugin doesn't own |
| [Caret menus](#caret-menus) | A list under the caret that a typed trigger opens |
| [Selection actions](#selection-actions) | Rows over the selection, or over a range you capture around the caret |
| [Insert catalogue](#insert-catalogue) | The blocks the insert menus offer, and adding your own |
| [Events](#events) | What the editor tells your plugin has happened, and the shapes it says it in |
| [Grammar helpers](#grammar-helpers) | The text rules your own grammar reads with, from `/plugin/grammar` |
| [Small helpers](#small-helpers) | A fallback for a drawing that failed, and a scan index |

### The plugin unit

_(pre-freeze / unstable)_ The installable package, what it brings, and the `Editor` each editor hands it back. Wiring and the traps: [The plugin unit](plugin-guide.md#the-plugin-unit) and [One process, many editors](plugin-guide/per-editor.md#one-process-many-editors).

| Export | Role |
| --- | --- |
| [`definePlugin`](#defineplugin) | Validate a plugin spec and return the plugin value, ready for the editor's `plugins` prop |
| `PluginSpec` | What you hand `definePlugin`: `name`, `version`, the `editor` range it runs on, `defaults`, `validate`, `needs`, `conflicts`, and `contributes(options)`, which each editor calls with its own options |
| `Plugin` | The plugin value that comes back. Call it with options (`toc({ maxDepth: 3 })`) to give one editor different ones |
| `PluginList` | A list of plugin values, whatever their options, as `needs` takes it |
| `Contribution` | What `contributes` hands back for one editor: its `blocks`, its `inlines`, a `setup(editor)` that runs once that editor mounts (a function it returns runs when the plugin's turned off or the editor goes), the `commands` it runs, its `inserts` rows, its caret `menus`, its `selectionActions`, its `pasteRewrites` of a whole paste and `blockRewrites` of pasted blocks, a `paint(block, ctx)` that says what to lay over a block of text, a `paintContainer(block, ctx)` for the classes and badge of a block holding other blocks (a list, a quote, a table row), a `paintDepends(block)` when your paint reads other blocks, answered from each block's own content (footnote numbers: [the document recipe](plugin-guide/reading-the-document.md)), a `code` highlighter for fenced code ([Code-block languages](#code-block-languages)), and `checksSpelling: true` if your plugin underlines misspelled words itself (the editor turns the browser's checker off on its prose while your plugin runs) |
| `Editor` | What `setup` and your commands get: the editor's `id` (the same for its life, unique on the page), its root `element`, the plugins on, the `mode` (a `Mode`), the theme, the `inserts` rows, `doc` (the document as it stands), `selection` (a `Selection`, or null), `view` (a `View`), `on` (the `Events` map), `run` and `can` (a command by value or id, with its argument; a block type's command with none runs on the nearest block at the caret whose type places it, or on each one a selection across blocks covers), `claims`, `openMenu` (types a caret menu's trigger at the caret and opens it), `openRows` (opens a selection action's rows over a range), `edit()` (a [`Draft`](#draft-draftresult)), `blockAt(at)` (the deepest block holding a document byte: a list item's paragraph, a table cell), `select(input)` (a caret's byte, a range, a block whole or table cells, scrolled into view first), `repaint(blocks?)`, which asks your `paint` again for those blocks, or every one on screen, `canImportImages` (whether the host imports pictures, read live) and `importImages(files, place)` (hands files to the host's import and lands what it answers at an `ImportPlace`, as one undo step that moves no caret and no focus). It's one object per plugin per editor, and a listener you add there goes away with your plugin |
| `ImportPlace` | Where `importImages` lands: `{ into, slot }`, a box and an index into its `children` (`children.length` is after the last; a title row is no child) |
| `ImportTicket` | Pictures waiting on the host's import: `files`, the pictures handed over; `slot()`, the slot they will land at as the place stands now, or of the child a paste over a selection lands in (`null` once that place is gone or the import has settled); and `settled`, an `ImportOutcome`. `importImages` hands one back, and the box it lands in lists that same object in `ctx.imports` |
| `ImportOutcome` | Which files `landed`, which the host `declined` (or never saw: no hook, not a picture) and which `failed`. A file is `failed` exactly when an `error` (`origin: 'clipboard'`) went out for it, so a Retry of yours and the host's own cleanup agree |
| `PluginError` | An error your plugin caused: its name, what the editor was doing with it (such as `install`, `validate`, `contributes`, `setup`, `dispose`, `paint`, `run shout/hello` for a command, `on('edit')` for a listener that threw, or `version check` in a dev build when this editor is outside your `editor` range, which still runs the plugin), and the cause |
| `BlockType` | A block type: its `name` (yours read `plugin/local` once an editor runs your plugin) and its `label` |
| `builtin` | The built-in block types by kind (`builtin.blocks.paragraph`), to place yours relative to one or tell what a block is, and the built-in inline types (`builtin.inlines.inlineCode`) for `piece.is`. A block narrowed to one reads that kind's data, read-only: `block.is(builtin.blocks.heading)` gives a `HeadingData`, and a kind with none (a paragraph, a quote) reads undefined |
| `HeadingData`, `SetextHeadingData`, `FencedCodeData`, `ThematicBreakData`, `LinkReferenceDefinitionData`, `ListData`, `ListItemData`, `TableData`, `TableRowData` | _(also from the main entry)_ The `data` of a built-in block of that kind, read-only. A heading's `level` (1 to 6; an underlined one's 1 or 2). A code fence's `info`, whether a closing fence ends it (`closed`), `fenceMarker` (the opening fence's character, a backtick or a tilde) and `fenceLength` (how many of it the opening fence has). A thematic break's `marker` (`*`, `-` or `_`). A link reference definition's `label` as written (fold case and spaces to match a reference), its `url` and its `title`. A list's `ordered`. A list item's `marker` as written, the gap after it included (`'- '`, `'10. '`: the only place an ordered item's number and delimiter are), `taskItem`, `taskChecked`, and `taskMarker`, the checkbox as written with its gap (`'[x] '`), or null. A table's `columnCount` and `alignments`. A row's `isHeader`, and `surplusCells`, a body row's cells past the header's count as written, which GFM shows none of (absent when there are none) |
| `lineBlock` | A block type that's exactly one line, matched whole by `match`. A `text` named group is the part you type in, the rest its marker. List it in `contributes(...).blocks` |
| `LineBlockSpec` | What `lineBlock` takes: `match`, plus `data(match)` and `write(data, text)` together when the line carries data. For a line a regex can't read (a closing run that counts only after a space, say), `match` is a function returning the text's `[start, end]` and the line's `data`, or null, with `write` beside it |
| `fencedBlock` | A block type opened by one line and closed by a later one: a code fence with your info string (` ```math `), or your own opening and closing lines. A code fence's closer grows past a body line that would close it |
| `FencedBlockSpec` | What `fencedBlock` takes: `fence`, one spelling or several |
| `container` | A block type holding other blocks. You say how its lines look in `lines` and the editor reads and writes them, so there's no opener or writer to write. Its children are the editor's to draw, inside your drawing |
| `inline` | An inline construct: a claim that starts at its `prefix` (`[[`, `#`), found by `match` and read into data by `read`, drawn as a `widget`, `as` a built-in `image` or `link` in your own syntax, or as its bytes with a `class`. List it in `contributes(...).inlines`; it reads only in an editor running your plugin |
| `InlineSpec` | What `inline` takes: `name`, `label`, `prefix`, `sample`, the matcher, one arm, and `after` (constructs on the same character it's tried after), `pair` and `split` |
| `RegexMatcher`, `FunctionMatcher` | The two matchers: a regex matched at the prefix with `read(match)`, or, for a match a regex would make slow, `match(text, at, end)` returning where the claim ends (-1 for none) with `read(claim)` |
| `InlineArm` | The four ways a claim draws. A widget's `draw` is `svelteView(Note)`, `reactView(Note)` or `vueView(Note)` of a component taking `WidgetProps`; `follow(data, editor, event)` runs on the host's link click (the `class` arm takes it too) and on Enter or Space on the widget's own tab stop wherever a plain click would follow (a button inside keeps its own keys and clicks where the widget has a tab stop of its own), with that click or key as `event`, its default already prevented (the `class` arm has no tab stop, so only a click runs it), `key(event, props)` gets a key while the widget is selected, `depends(block)` says what the drawing reads of each top-level block, answered from its own content (a footnote reference's number: [the document recipe](plugin-guide/reading-the-document.md)), and `textContent(data)` is what a reader reads it as (`block.textContent`, an outline's label), its bytes without one |
| `Widget` | How a widget edits: what a key deletes, what an arrow and a click do (step over, select, or show its bytes; follow), `height: 'tall'` for one that stands like a picture, and `caret(el, point, source)`, the offset into its bytes a click names, for a drawing only you can map (null keeps the editor's own landing) |
| `WidgetProps` | What a widget's drawing gets: its `data`, `source`, `from` and `to` (document bytes, read when you ask), `mode` (a `Mode`), `theme`, your plugin's `editor` and `depends` (what your `depends` answered for each top-level block, in `editor.doc.blocks`' order, never changed after it's handed to you; empty without one). It's told again when any of them change |
| `Inline` | An inline construct as you list it: its `name` (`plugin/local` once an editor runs your plugin) and its `label`. `piece.is` takes it |
| `mark` | A rich-text mark, like a highlight: one character, once or twice, on each side (`==`), which pairs like `~~`, edits like `**` in live mode (hidden runs, letters at its end join it, Enter closes and reopens it) and draws its text in `tag` with `class`. List it in `contributes(...).inlines` |
| `MarkSpec` | What `mark` takes: `name`, `label`, `marker`, `chord` (required: where its runs are hidden, it's the only way out of the mark at its edge), `after` (the mark it nests inside when several are written at once: a built-in mark or one of a plugin's, listed in any order; two marks at one place nest by name), `tag`, `class` and `sample` |
| `Mark` | A mark as you list it, with `toggle`, the command its chord runs. A host rebinds the chord by that command's id (`plugin/toggle-name`), and `editor.claims` answers for it |
| `markerPair` | Two markers around ordinary text, in one block or in two, like a comment's anchor. Each side is claimed by its own matcher and draws nothing in live mode; you match the sides up by their `piece.data`. A letter typed at a side joins its pair's text, and a live removal that takes one side and keeps the other puts it back. List it in `contributes(...).inlines` |
| `MarkerPairSpec` | What `markerPair` takes: `name`, `label`, `open` and `close` (each a `MarkerSide`), `sample`, `text`, the side of each marker a letter typed at it joins (by default the text between them), and `key`, which returns what the two sides of one pair share (an id), so a removal keeps overlapping pairs apart (without it, sides pair by nesting order) |
| `MarkerPair` | A marker pair as you list it: `open` and `close`, each an `Inline` that `piece.is` takes, named `plugin/name-open` and `plugin/name-close` |
| `MarkerSide` | One side of a marker pair or a wrap, as `open` and `close` take it: a `prefix` and a matcher, the same two forms `inline` takes. Its `read` returns the side's data, such as the pair's id |
| `wrap` | An opening and a closing side holding ordinary text in one block, read as one construct: the editor finds the closing side, the text edits as text, and both sides hide in live mode ([the guide](plugin-guide/inline-kinds.md#text-with-something-behind-it-wrap) has how its edges behave). Its shape can still change before the freeze. List it in `contributes(...).inlines` |
| `WrapSpec` | What `wrap` takes: `name`, `label`, `open` and `close` (each a `MarkerSide`), `class` for the element the text is drawn in, `copy` for what other apps get of it (`'whole'`, the default, or `'content'`), and `sample` |
| `WrapData` | A wrap's `piece.data`: `open` and `close`, what each side's `read` returned |
| `ImagePiece`, `LinkPiece` | What an `as` arm's `image(data)` or `link(data)` returns, and what its `write` gets back after a resize or a link card edit. Without `write` those edits are refused. A link's `text` is a run of its bytes: its one run after the prefix, or the one starting at `at` in the claim. Give `at` whenever the text can appear elsewhere in the claim (a wiki link's alias): without it such a claim is left as plain text, and a dev build warns |
| `ContainerSpec` | What `container` takes: `lines`, plus `joins` (default true: text joined to its end from below lands in its deepest text block), `merges` (`{ key? }`: a pasted one joins the one it lands in, rather than nest, and with a `key` only where the two share that data field; without `merges` it nests, and a container closed by a line of its own always nests, so fenced and colon lines take none), `closable` (`{ closed(data), set(data, closed) }`, for a body that folds away under its title row, as `<details>` does; a closable container needs a title row: fenced lines with a `title`, or colon lines, whose fold writes the name its `set` returns into the opening line), `layout` (default `'stack'`; `'strip'` lays the children side by side with every one mounted, and then needs `height`), `reorders` (Alt+Arrow and a grip move a child among its siblings and the box past the first and last, never the title row; default true for marked and indented lines, false for fenced and colon ones), `takesChildren(pasted)` (true lands a paste inside the box as children instead of in the caret's line: after the caret's child (or, in a `'strip'`, the one whose picture is selected), before it from that child's start, first from the title row; a block of its own, as the `/` menu inserts, goes after the caret's child; a picture is asked about once the host's import has answered, and declaring it takes a picture dropped on the box at the slot under the pointer, whatever it answers), `draw` and, with it, `depends` |
| `ContainerLines` | The line shapes a `container` takes: a `marked` one (a marker on every line, with a `head` line or not) or an `indented` one, the same shapes as [`LineShape`](#lineshape-markedlines-indentedlines), or lines of its own around the body from `fencedLines` or `colonLines`. Their data is an object, never an array. An indented container shows its marker ahead of its first child's text, read-only |
| `Fence` | `{ info }` takes over code fences with that info string; `{ open, close, escape?, oneLine? }` opens on a line `open` matches and closes on the line `close` spells. A body line spelling the closer goes through `escape`, or ends the block there without one; a dev build warns when what `escape` returns still spells it. A write that cuts the closing line puts it back. Unclosed, the opening line stays plain text. With `oneLine`, the whole block may also sit on one line: `open` at the line's start, then its text, then the closer ending the line (`$$x^2$$` for `{ open: /\$\$/, close: '$$', oneLine: true }`). Such an `open` can't end in a `$` anchor. A line break typed into the text puts the opener, the text and the closer on lines of their own |
| `BlockInsert` | A block type's `insert`: its row in the insert menus (`label`, `icon`, `keywords`, the Markdown it `insert`s), listed as `plugin/name`, or `{ none: 'why' }` for a type nobody inserts from a menu |
| `Completion` | A block type's `complete`: a typed or entered line (`on`) that `line` matches, written out as `complete(match)`'s lines with the caret where it says. A completion that wouldn't read back as the block type is refused |
| `BlockCommon` | What every block type answers: `name`, `label`, `dragLabel` (what the drag ghost calls it, for a block whose first words read badly as a name; without it the ghost shows those words), `icon` (an `Icon`: a glyph's name, or your own `{ svg }`), `sample`, `insert`, `role` (`prose` merges with its neighbours, an `object` is picked up whole), `interrupts`, `before` (the built-in types it goes ahead of), `height(block, metrics)` (the pixels to hold before it's drawn, the editor's margin left out), `complete`, `chords`, `actions` and `commands` (ones it answers with no key or row, for a host to bind or run) |
| `BlockKey` | A key in a leaf type's `chords`: a `Chord`, or `Enter`, `Backspace` or `Delete`. A container type's `chords` take a `Chord` only, and none the text inside types, deletes, pastes or moves the caret with. A key a block inside binds itself runs there first, and `Tab` is the page's |
| `BlockAction` | A row of a block type's own menu: a `label`, an `icon` and the `command` it runs on the block the menu opened over (its `when` greys the row). `label` can be a function of that block, asked each time the menu opens, so a row can say "Expand" or "Collapse". A label function that throws, or answers no text or blank text, shows the command's `title` instead and reaches `onError` |
| `HeightMetrics` | What `height` reads besides the block, in px: the editor's `width`, `lineHeight` (a wrapped line of prose), `codeLineHeight`, `avgCharWidth`, `blockChrome` (the margin and padding the editor adds to your answer) and `imageBlockMinHeight`. The editor hands every block the same object, so read it during the call |
| `LeafCommon` | What a block holding text adds: `body` (`markdown` or `literal`) and how it draws (`LeafDraw`) |
| `LeafDraw` | `edit`, `draw` and `depends`. `edit: 'text'` keeps the text always editable, writing every keystroke; `edit: 'source'` shows your drawing until the caret comes in and writes the text once as it leaves; `edit: 'box'` lets no caret in. Without `draw` a block is plain text; with it the default is `'source'`. `renderSource(text, paint)` paints the block's text as any DOM node, a `lineBlock`'s `text` group or a `fencedBlock`'s body, and the editor draws the line's marker or the fence lines around it, dimmed. With no `draw` the editor draws the text alone; a `lineBlock` that gives neither `renderSource` nor `edit: 'source'` is the editor's own text block, inline Markdown and all. `reshapeSource` reshapes the whole shown text. `depends(block)`, which needs a `draw`, is what your drawings read of each top-level block, answered from its own content (a table of contents, its headings: [the document recipe](plugin-guide/reading-the-document.md)) |
| `Drawn` | What `draw(block, ctx)` hands back: your `dom`, and optionally `caret` (where a click on your picture of the text lands: an element whose text is the block's, or a function of a `ViewportPoint`), `update`, `keep` (events the editor leaves to you), `focus`, `save`, `controls` and `destroy`. Without `update`, what `draw` drew stays, so a drawing that shows its bytes, mode, theme or `depends` answers needs one. `save` writes text your own field holds and hasn't written; the editor calls it before an undo or a redo that reaches the editor, before a mode change, and when the block leaves the window, and a new document drops the text. Commit inside it, before it returns, so that undo takes the write back. `controls` is what your block type's own commands are handed as `run`'s third argument while the block is drawn |
| `DrawContext` | What every drawing gets: `editor`, `mode` (a `Mode`), `theme`, `focused`, `depends` (what your block type's `depends` answered for each top-level block, in `editor.doc.blocks`' order, never changed after it's handed to you), `render(el, produce)` (a renderer's output cached per bytes, as typed while the source is open, and theme; the source and the error when it throws), `keepScroll()` and `follows(event)` (whether a click or a key on a link your drawing holds follows it: the click the host picked for links, or Enter or Space on the focused link) |
| `ViewportPoint` | The viewport point a click names, as `Drawn.caret`'s function and `Widget.caret` get it: its `x` and `y`, and `offsetIn(el)`, the character offset in your element's own text nearest the point, clamped into the box its text paints in (null where it holds no text). Scale that offset to your text when your picture isn't it |
| `TextDrawContext` | Adds `source`, the editor's element for the block's text, for you to place, and `typed`, the text inside the markers as typed, before an `edit: 'source'` block writes it |
| `ContainerDrawContext` | Adds `children`, the editor's element holding the block's children, for you to place; `title`, the title row's own element (the first of `children`), to point an `aria-labelledby` at or place a control beside, and never to move (null with no title row, or while the row is out of the window); `drag`, `{ slot }` while pictures are dragged over a box whose type has `takesChildren` and null otherwise, for you to draw the drop cue from (the editor draws none there; the slot counts `children`, the title row left out); `imports`, the `ImportTicket` of every picture import waiting to land as the box's children, oldest first, whether a paste, a drop or an `importImages` call started it, for you to draw the wait from; and, for a `closable` type, `closed` and `setClosed(closed)`. `setClosed` writes the fold as one undo step and puts a caret in the body on the title row; in reading mode it changes only what shows, and the bytes show again once reading mode ends. Called after your drawing is destroyed, it does nothing. A search match, `view.reveal` and `Enter` in the title open a closed body the same way |
| `BoxDrawContext` | Adds `leave(edge, x?)`, which hands the caret to the neighbour past `edge` from an editing surface of your own, and `focusWhole()`, which gives the box whole-block focus back from a surface of your own. An Escape in a field of yours does that too, unless your handler calls `preventDefault` |
| `BoxFocus` | `Drawn.focus` for a box with an editing surface of its own: `enter` takes the caret at an edge (with the column an up or down arrow keeps) or back at an offset, and `offset()` says where its caret is |
| `svelteBlock`, `SvelteBlockProps`, `SvelteBlockOptions`, `reactBlock`, `vueBlock`, `BlockProps`, `ReactBlockOptions`, `VueBlockOptions`, `useDrawn` | _(`svelteBlock` from `/svelte`, the others from `@voithos-labs/aragonite-react` and `-vue`, and each has its own `useDrawn`)_ A `draw` from your component. It gets `{ block, ctx, Slot }`, and `<Slot of="source" />` (or `"children"`) is where the editor's element goes. `className` lands on the block's element; React's `wrap` adds your providers, Vue's `app` renders in your app's context, and Svelte's `context` is the map `getContext` reads (state your `contributes` made for one editor, say). Your component adds a `focus`, `keep`, `caret`, `save` or `controls` with `useDrawn(() => ({ focus }))`, and the editor calls that function each time it needs one, so a ref's element is there by then |
| `Doc` | The document at one version: its `text`, its `eol`, its top-level `blocks`, `blockAt(at)` and `walk()` (every block, depth first). Each block is built only when you reach it. `current` turns false once a write replaces it; its `text` stays that version's, but its blocks read the document as it stands, so read `editor.doc` again after an `await` |
| `grammar`, `Grammar` | `grammar(plugins).parse(text)` reads text into a `Doc` the way an editor running those plugins would, with no editor mounted: a build step, a test, a server |
| `Block` | A block as your code reads it: its `type`, `data`, `text`, `body` (its markers left out, a fenced block's fence lines with their line breaks; a container's is what its children hold, and a table keeps its bytes), `textContent` (its text as a reader reads it: an entity as its character, an image as its alt, a widget as its type's `textContent`, a container's children a line each and a table row's cells joined by a tab) and `children` (a title row is its `title`, not a child), its `parent` and `index`, whether its text is `prose`, `from` and `to` (its bytes in the document, read when you ask, so a box writes its body with `edit().body(block, text)` and all of itself with `edit().replace({ from: block.from, to: block.to }, text)`; both -1 where it isn't placed, which a key typed in it can make it, so ask the document again or take the block `update` hands you), `walk()` over it and every block inside it (a title row right after its container), and `is(type)` to narrow its data. A node reads as one `Block` while the document holds it. On a title row the pair spans what the row itself holds: the whole `:::note Title` line, or just the title inside `<summary>` tags, which are the container's. That title's pair and its `text` hold no line ending (nor do a table cell's), so write none over it. The container's `title` says where the title text sits on either, past a `:::name`. On a fenced container with no title line, that pair is empty, at the end of the opening line: write a line break and the whole title line there, never the text alone. Its `pieces` are its inline content in document bytes, and `byteAt(i)` and `offsetAt(byte)` turn an offset into `text` into a document byte and back (in a quote, its lines' markers sit between; past a line ending, as at `to`, `offsetAt` answers null) |
| `Piece` | One piece of a block's inline content: its `kind` (core's names: `text`, `emphasis`, `strong`, `strikethrough`, `inlineCode`, `link`, ... or a plugin's), `from` and `to` in document bytes, its `text`, its `data` (what a plugin construct's `read` returned; undefined on a built-in or a mark), its `children`, its `content` (`from` and `to` of the text between its markers, empty or not; null on a piece with none), and `is(type)` to narrow its data. A `text` piece holds one line at most, so its character `i` is at byte `from + i` |
| `InlineType` | An inline construct's type, as `piece.is` takes it: one of `builtin.inlines`, or a plugin's |
| `Mode` | A presentation mode as a plugin reads it: its `name`, whether it's `editable`, and where its `markers` show (`shown`, `hidden`, in the caret's block or the construct under the caret) |
| `View` | Where the document sits on screen, in document bytes and viewport rects: `boxOf(block)`, `boxesOf({ from, to })` (one box per line of text, one per cell), `caretBox()` (null with no caret in a block: under a range across blocks, at a caret between blocks, or in a form field, yours too), `caretBoxAt(at)` (the box the caret would have at that byte, placing nothing, so you can draw another user's caret there; null while its block is windowed out), `posAt({ x, y })` (the byte a click there would put the caret at, placing nothing), `reveal(block or byte, { align })` (true once it's on screen; `align` places the block, and a byte then shows its own character, scrolling a long code line sideways if it must) and `overlay(el, block or byte, gone?)`, which pins your element at the block's top-left corner (or the byte's character, or where the caret would sit at a byte with none) through scrolls and edits, hides it while a scroller inside the document has that place out of view, and returns the call that takes it off; `gone` hears it come off, by that call or by itself. A block that isn't placed (its `from` is -1) reveals false and drops its overlay, as a key typed inside it can make it, so pin again on the block you read next. A block from another editor or a parsed document isn't placed here either: `boxOf` gives null, `reveal` false, an overlay on it never pins, and a dev build warns once. Keys and right-clicks inside an overlay are yours, as in the host's header. `pin(el, byte, gone?)` holds your element where the caret would be at a byte through every write, and returns its `Pin`: another person's caret. `track(measure)` runs your own measure now and again whenever the text may have moved, for what you lay out yourself: read boxes in it, and write in the function it returns. Your plugin's pins and tracks come off with it, and what one throws is reported under its name |
| `Pin` | What `view.pin` returns: `move(byte)` puts it elsewhere (a byte outside the document hides it until the next `move`), `off()` takes it off. Your element gets the caret's height as `--editor-pin-height`. Text typed at the byte goes before it, a `load` takes it off, and `gone` hears that |
| The `plugins` prop | Each editor reads the plugin values it lists, on its own: their block types, commands, paint and paste rewrites, and nothing from a plugin it leaves out. The host's `use` changes the list later |
| [`Draft`, `DraftResult`](#draft-draftresult) | A write in the document's bytes from `edit()`, and what its commit came to |

#### `definePlugin`

```ts
function definePlugin<Options extends object = Record<never, never>>(spec: PluginSpec<Options>): Plugin<Options>;
```

Checks a spec at definition time and returns the plugin value: `name` (a lowercase letter, then letters, digits and hyphens), `version`, the `editor` range it runs on, and `contributes(options)`, which each editor calls with its own options. The rest of the spec, and the traps: [The plugin unit](plugin-guide.md#the-plugin-unit).

#### `Draft`, `DraftResult`

```ts
interface Draft {
	readonly stale: boolean;
	replace(range: { from: number; to: number }, text: string): this;
	insert(markdown: string): this;
	data<D>(block: Block<D>, data: D): this;
	body(block: Block, text: string): this;
	insertBelow(markdown: string): this;
	commit(options?: { caret?: number; origin?: unknown }): Promise<DraftResult>;
	end(): void;
}

type DraftResult =
	| { ok: true }
	| {
			ok: false;
			reason: 'moved' | 'unloaded' | 'off' | 'reading' | 'overlap' | 'illegal' | 'busy' | 'empty' | 'closed';
			message: string;
	  };
```

The way your plugin writes bytes, from `edit()` on the `Editor` your `setup` gets (a host gets the same from `EditorInstance.edit()`). Positions are byte offsets into the document's text as it stood when you called `edit()`, so you can measure a range, go fetch something, and write when it comes back:

```ts
const draft = editor.edit();
const card = await fetchCard(query); // the author keeps typing meanwhile
const result = await draft.replace({ from, to }, card).commit();
if (!result.ok) console.warn(result.reason, result.message); // 'moved': they typed inside it
```

- `replace(range, text)` swaps bytes `from` to `to` for `text`. Chain as many as you like; two far-apart ranges are still one undo step. The text goes in as you give it, line endings included, so in a CRLF document write the ending `doc.eol` names. These are the document's bytes, markers and all, so a new line you write inside a container carries the container's marker (`> `, a list item's indent) in `text`. Write an opener on a line of its own (a `$$`, a fence, a `:::note`) above a block that would close it, and the editor adds its closing line under it, same as it does for one the author types. Start a block on the line after a hard break (a backslash ending the line above) and the editor drops that backslash, which would read as text once its line leaves the paragraph. A range that covers the backslash leaves it to you.
- `insert(markdown)` puts Markdown in at the caret once the replacements land. It lands where the host's `insertMarkdown` would, the same bytes and caret, and goes in as written: no paste rewrite reads it, yours included, and a URL over selected text stays a URL instead of linking it. It's how a program inserts Markdown. `insertBelow(markdown)` makes it a block of its own instead, as `placement: 'below'` does, in the same undo step.
- `data(block, data)` sets the data of a block your `draw` was handed, rewriting only the bytes that carry it: a line block's line through its `write`, a container's head or first line. Inside a quote the `> ` stays. It's refused as `moved` if the block changed since you read it (checked at commit, so `stale` doesn't watch it), and as `illegal` on a built-in block, whose markers are its data (write `## ` with `replace` instead). A block with no data, or one you haven't narrowed with `is`, won't compile here.
- `body(block, text)` sets a block's `body` to `text`, as a box writes the text it edits. Each line gets the block's own line ending, a line added inside a quote or a list gets its markers, a fence grows when a line of `text` would close it, and a one-line `$$x$$` given lines takes them between fence lines of their own. `body(block, block.body)` writes nothing. It's refused as `moved` once the block changed since you read it, and as `illegal` for a block with no body, a line break in a `lineBlock`, or a line a fixed closer with no `escape` would end on.
- `commit({ caret })` writes it all as one undo step, with the caret at byte `caret` of the text as you wrote it (a closing line the editor added above it pushes it down for you). Leave `caret` out and the author's caret stays where it is, since a write landing while they type shouldn't drag them anywhere. `origin` comes back as `EditInfo.origin` on the `edit` of what the commit replaces, so the code that wrote it can tell its own write. What `insert` and `insertBelow` add lands as a paste does, and its `edit` comes back without it.
- `stale` turns true once a write elsewhere touches one of your ranges, or the host loads another document. It's reactive, so a Svelte effect reading it reruns.
- `end()` drops the draft without writing. One you just let go of is dropped eventually too, but ending it stops the editor tracking writes for it right away.

What a commit can come back with (nothing throws in production, and a refused commit writes nothing):

| `reason` | When |
| --- | --- |
| `moved` | Something wrote inside one of your ranges since `edit()`. Text written right before or after a range doesn't count, it just moves the range, except inside a quote or a list, where the same letter typed right next to a range counts as inside. Also a commit made while an undo or redo puts its step back: commit before that, as `save` does |
| `unloaded` | The host loaded another document |
| `off` | The host turned your plugin off in this editor (`use`). Turning other plugins on or off doesn't count, your ranges just follow the bytes |
| `reading` | The editor's in reading mode |
| `overlap` | Two of your own ranges overlap. Inserts at one byte don't: they land in the order you called `replace`, in front of a range starting there |
| `illegal` | A range runs past the document's end, or splits a `\r\n` or a character's surrogate pair (the two halves of most emoji), or the insert had no caret to land at |
| `busy` | You committed from inside a callback the editor is waiting on (`when`, `accepts`, `rows`, `capture`, a paste rewrite), or while another write was still running. `run`, `select`, `openMenu` and `openRows` refuse there too |
| `empty` | Nothing to write: no ranges, only the bytes already there, or the draft was ended |
| `closed` | The menu the row was picked from closed before the write (a selection action's row) |

### Drawing with a component

_(`svelteBlock` and its `useDrawn` from `/svelte`; the others from `@voithos-labs/aragonite-react` and `-vue`)_ Their row is in [The plugin unit](#the-plugin-unit).

```ts
function reactBlock(Component, options?: { className?; wrap? }): (block, ctx) => Drawn;
function vueBlock(component, options?: { className?; app? }): (block, ctx) => Drawn;
function svelteBlock(Component, options?: { className?; context? }): (block, ctx) => Drawn;
function useDrawn(parts: () => { focus?; keep?; caret?; save?; controls? }): void;
```

Make a block type's `draw` from a component, which gets `block`, `ctx` and `Slot` as props (`BlockProps`, `SvelteBlockProps`). `<Slot of="source" />` (or `"children"`) places the editor's element. `className` lands on the block's element; React's `wrap` and Vue's `app` hand your providers in. The block type's `depends` answers reach the component as `ctx.depends`.

`useDrawn`, called in the component (a hook in React, in `setup` in Vue, at init in Svelte), adds what a plain `draw` hands back beside its `dom`: `caret`, `focus`, `keep`, `save` and `controls`. The editor calls the function each time it needs one, so a ref's element is there by then. The component's `controls` aren't checked against your commands' `H` (the wrapper takes its type from them), so keep the two in step.

```tsx
const draw = reactBlock(Dice, { className: 'dice' });

function Dice({ ctx }: BlockProps<never, BoxDrawContext>) {
	const button = useRef<HTMLButtonElement | null>(null);
	useDrawn(() => ({
		focus: {
			enter: () => button.current?.focus(),
			offset: () => (document.activeElement === button.current ? 0 : null)
		}
	}));
	return <button ref={button}>roll</button>;
}
```

A block for each shape, the die whole: [React and Vue blocks](plugin-guide/react-and-vue.md).

### Container lines

_(pre-freeze / unstable)_ A `container` says how its lines look in `lines`, and the editor reads and writes them, so there's no opener or writer to write. Its own furniture (the border, the title line, an icon) comes from its `draw` ([the walkthrough](plugin-guide/container-walkthrough.md#walkthrough-a-conspiracy-container-end-to-end)). The `:::name` grammar itself is the [directives guide](directives.md)'s subject.

| Export | Role |
| --- | --- |
| [`LineShape`, `MarkedLines`, `IndentedLines`](#lineshape-markedlines-indentedlines) | How your container's lines look, as data on `container.lines`: a marker on every line, or a marker and an indent |
| `fencedLines`, `FencedLines` | Lines of your own around the body, like `<details>` and `</details>`: `fencedLines({ open, data, write, title, close, escape })`. Only the lines `write` and `close.write` spell open and close the block, and in a body a line that spells both, as a bare fence can, closes. With a `title`, the line under the opening one must be one `title.match` reads: it's the title row (child 0), its `text` group the title. `title.label` is what a screen reader and the block menu call the row (default "Title") and `title.className` the class on its text element (default `title-row`); the row's kind is the container's with `.title` after it. With `title.optional`, the title may also be missing (the row is empty, and typing there writes the line), follow the opening line's text, or stand under blank lines; the opening lines stay as written until the title changes. Keep `match` strict then: if it reads ordinary text, the body's first line becomes the title. A nested pair spelled that way stays inside, and a code fence's lines are code. `open` and `close.match` read every spelling a browser takes for those lines: a body line goes through `escape` where it pairs with nothing, read with the written spellings alone or with every spelling, and a dev build warns when what `escape` returns still reads. The editor writes every line from the data and the title, bar an optional title's opening lines, above |
| `colonLines`, `ColonSpec`, `ColonLines` | A `:::name` box: `colonLines({ names, title })`. Its opening line is its title row, shared by every `:::` box (kind `directiveOpenerLine`); `title.label` is what a screen reader calls it there (default "Title") and `title.className` a class on its text. The data is `{ name }`, the name after the colons; anything else on the line (`{.wide}`, a title) is the row's text, which an edit of the row writes, and `edit().data` writes the name alone, refusing one the type doesn't hold. Listing a colon type brings `directives` into that editor, so a name your editor doesn't list reads as a generic box, and `::leaf` and `:text[]` read too. Two types in one editor can't share a name: the later one is left out. |
| `QUOTE_LINES` | The built-in quote's lines, to build yours on (an alert is a quote with a head line) |
| `headedLines`, `HeadedLines` | Marked lines under a head line that holds no child, like an alert's `> [!NOTE]`. `headedLines({ ...QUOTE_LINES, head })` makes one |
| `directives` | The generic `:::name` box, `::name` leaf and inline `:name[]` directive, as a plugin for an editor to list. Any colon type brings it, so list it only to read directives without one. A type your editor lists takes a `::name` line or a `:name[` run first. `definePlugin` refuses the name |

#### `LineShape`, `MarkedLines`, `IndentedLines`

```ts
container({ ..., lines: LineShape<YourData> })
```

Say how your container's lines look and the editor writes them for you. It keeps every line an edit didn't touch the way the author spelled it, and writes new lines your way.

- `marked`: a marker on every line, like a quote's `>`. `first` and `rest` are what it writes; `reads` is how a marker reads back, and it has to read `first` and `rest` whole (a dev build throws where your plugin installs if it doesn't). `lazy` says a line without the marker can still continue a paragraph. A `head` is a first line that holds no child (an alert's `> [!NOTE]`), and you give the shape one with `headedLines({ ...lines, head })`: `match` reads it after the marker, `data` turns the match into your data, and `write` spells it, for a new head or one whose data changed (an untouched one keeps the author's spelling). A blank line gets `first` or `rest` without its last space.
- `indented`: a marker on the first line and an indent after, like a footnote. `open` reads the marker, `data` turns the match into your data, `first(data)` writes the marker back, and `rest(data)` is the indent. It's spaces only, and its width is the column the body starts at (a tab counts to the next multiple of four, same as the parser). A `link` makes the marker's first `length(data)` characters a link named `label(data)`, like a footnote's `[^1]` back to its reference: `follow(data, editor, event)` runs on the click the host picked for links, and on Enter in reading mode, where the link is a tab stop, with that click or key as `event`, its default already prevented. Any other click on it puts the caret in the body.

The block's `data` is what your `data` returns. It's an object and not an array, since the editor lays it over what the old first line read: `IndentedLines<string>` doesn't compile, a plugin whose container's sample reads anything else is left out at install, and a dev build warns where it writes anything else. The bundled footnote definition, trimmed:

```ts
const definition = container<{ label: string }>({
	name: 'definition',
	label: 'Footnote',
	lines: {
		shape: 'indented',
		open: /^ {0,3}\[\^([^\] \t\n\v\f\r]+)\]: ?/,
		data: (match) => ({ label: match[1] }),
		first: (data) => `[^${data.label}]: `,
		rest: () => '    ',
		lazy: true
	},
	sample: '[^1]: A footnote definition.\n    with an indented continuation.\n',
	insert: { none: 'a definition is typed below the text that cites it' }
});
```

### Code-block languages

_(pre-freeze / unstable)_ What highlights fenced code. The editor ships no grammars: a fence paints plain until a plugin value contributes a `code` highlighter. The first-party one is the `highlight` package (`@voithos-labs/aragonite-highlight`), with 24 common languages by default and every highlight.js grammar for a host that passes `allLanguages`; its README (`packages/highlight/README.md`) has its options. A language no listed highlighter knows isn't an error: the fence still authors, commits and round-trips, and its body paints plain.

| Export | Role |
| --- | --- |
| `CodeHighlighter` | What `contributes(...).code` answers: `highlight(body, language)` gives the body's tokens, `null` for plain, or a promise of either, and `languages()` lists what it answers, in the order the picker shows them. Several plugins may contribute one; the picker lists each plugin's rows after the ones before it, and for each spelling the first plugin listing it is asked. The `highlight` package is one |
| `CodeToken`, `CodeLanguage` | A token is `{ from, to, class }` in body offsets (tokens nest or don't overlap, and of two over one range the first listed is outside); a language is `{ name, aliases? }`, one picker row with its search keys |
| `CodePainter` | `renderSource`'s second argument: `code(body, language)` paints a body through the editor's highlighters, plain where none answers, and repaints when a late answer arrives |

A grammar the package doesn't highlight (one you wrote, say) goes on its engine, loaded the first time a fence names it:

```ts
import { highlight } from '@voithos-labs/aragonite-highlight';
import { highlightJs } from '@voithos-labs/aragonite-highlight/renderer';

const code = highlight({
	renderer: highlightJs({
		languages: { mylang: { load: () => import('./mylang-grammar'), aliases: ['mlg'] } }
	})
});
```

The picker shows `mylang` once, after the package's own rows, and `mlg` is a search key for that row, so a user typing `mlg` finds it without knowing the full name.

A plugin with a language of its own contributes a highlighter for that language alone, and an editor may list it beside the `highlight` package:

```ts
import { definePlugin, type CodeToken } from '@voithos-labs/aragonite/plugin';

const LANGUAGES = [{ name: 'recipe', aliases: ['rcp'] }];

export const recipe = definePlugin({
	name: 'recipe',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		code: {
			languages: () => LANGUAGES,
			highlight: (body: string): CodeToken[] =>
				[...body.matchAll(/\b(?:mix|bake|rest)\b/g)].map((step) => ({
					from: step.index,
					to: step.index + step[0].length,
					class: 'code-tok-keyword'
				}))
		}
	})
});
```

- **The theme colors these classes:** `code-tok-keyword`, `-string`, `-number`, `-literal`, `-comment`, `-type`, `-function`, `-variable`, `-operator`, `-punctuation`, `-meta`, `-attr`, `-regexp`, `-symbol`, `-subst`, `-added`, `-removed`, `-heading` and `-link`, in light and dark. Any other class is yours to style.
- **Hand back the same `languages()` array** while the list holds; the editor rebuilds its language table when it gets a new one.
- **Answer at once when you can.** A promise leaves the fence plain until it settles, on every edit, so an engine that always answers later (a worker, say) unpaints the fence at each key.

### Plugin views

_(pre-freeze / unstable)_ What an inline widget, a painted widget or badge, and a caret menu's row are drawn with. The editor makes an element, hands it to your view with that slot's props, calls `update` when the props change and `destroy` when the slot drops it. A view that throws anywhere in there costs only itself: its slot draws the fallback (the source, no widget, the default row) and the `error` event gets one report. The recipe: [Rendering it as a widget](plugin-guide/inline-kinds.md#rendering-it-as-a-widget).

| Export | Role |
| --- | --- |
| `PluginView` | `(target, props) => handle`: draw into `target`, an element the editor made for you and removes once you're destroyed |
| `PluginViewHandle` | What a view hands back, both optional: `update(props)` takes the slot's next props (leave it out and what you first drew stays), `destroy()` releases what you hold, a framework root or a listener, and a promise it returns has its rejection reported |
| `svelteView` | _(from `/svelte`)_ A Svelte component as a view for any of these slots, as long as the props it declares are ones the slot passes: it's mounted into the target with the props live, so `update` re-renders only what reads a prop that changed |
| `reactView`, `ReactViewOptions` | _(from `@voithos-labs/aragonite-react`)_ A React component as a view for any of these slots, with the slot's props as its props; `update` re-renders it, `destroy` unmounts its root, and `wrap` hands it your providers |
| `vueView`, `VueViewOptions` | _(from `@voithos-labs/aragonite-vue`)_ A Vue component as a view for any of these slots, given the props it declares; `update` re-renders it, and `app` hands it your app's `provide`s and plugins |

### Commands and keybindings

_(pre-freeze / unstable)_ Which tier dispatches what: [Block commands](plugin-guide/commands.md#block-commands).

| Export | Role |
| --- | --- |
| [`command`](#command) | Make a command your plugin lists in `contributes`. An editor runs it by value, as `yourplugin/id`, or by its chord |
| `Command` | What `command` hands back. Its `id` reads `yourplugin/id` once an editor installs your plugin |
| `CommandSpec` | What `command` takes: `id`, `title`, an optional `chord`, `overRange`, `when(editor, arg)` and `run(editor, arg, controls, how)`, both handed your plugin's own `Editor`. A block type's own command gets the block's `Drawn.controls` as `controls` while the block is drawn, and undefined while it isn't |
| `Chord` | A chord as a type: `Mod`, `Alt` and `Shift` in any combination, then the key. Only a command that can run without its argument takes one, since a key can't hand it anything; a block type's `chords` hand theirs the block |
| `CommandId` | A built-in command's id, which `run` and a host's `keybindings` take too. `decorations.activateAtCaret` ships with no chord at all: it runs the `activate` of the painted mark under the caret ([Interactive marks](plugin-guide/decorations.md#interactive-marks-click-hover-and-the-keyboard)) |
| [`CommandRun`](#commandrun) | The fourth argument a command's `run` gets: `afterRemoval` |
| [`neverACommand`](#neveracommand) | Whether a keydown can never be a command: the IME's, or a key event naming no key |

#### `command`

```ts
function command<A = void, H = unknown>(spec: CommandSpec<A, H>): Command<A, H>;
```

A command your plugin lists in `contributes`. The editor puts your plugin's name in front of the id, so `id: 'hello'` in a plugin named `shout` runs as `shout/hello`.

```ts
const shout = definePlugin({
	name: 'shout',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		commands: [
			command({ id: 'hello', title: 'Say hello', chord: 'Mod+Alt+H', run: () => console.log('hello') })
		]
	})
});

handle.run('shout/hello'); // true, and "hello" in the console
handle.can('shout/hello'); // true; false in reading mode, or where `when` says no
```

`overRange` says what a block type's key for the command does over a selection, and what `run` with no block does over one: `'eachBlock'` (the default) runs it on each selected block of the type and keeps the selection; `'afterRemoval'` removes the selection as typing would, then runs it on the block where the text would land. Its `when` is asked of that block, as it stood, before anything is removed. A refusal removes nothing and runs nothing, and the key does what it would with no binding: Enter over the selection still removes it and breaks the line. A `when` that refuses at a caret hands the key on the same way, and `claims` answers false for a key nothing else binds there. `run` over a selection across blocks goes the same way. The fourth argument `run` gets, a `CommandRun`, says whether a removal came first:

```ts
run(editor, block, controls, how) {
	if (block.text === '' && !how.afterRemoval) return leaveBlock(editor, block);
	return splitHere(editor, block);
}
```

A block type's own command (one in its `chords`, `actions` or `commands`) reaches the block's drawing through `H`, the `controls` the drawing declares. A command whose `H` the drawing doesn't hand won't compile on that type, and one the type doesn't list never gets them. A component's `useDrawn` controls aren't typed against the command, so `check`'s `drawnCommand` row runs each command with what the component hands:

```ts
const edit = command<Block<never>, { open(): void }>({
	id: 'edit',
	title: 'Edit diagram',
	run: (_editor, _block, ui) => (ui ? ui.open() : false) // undefined while scrolled away
});
// fencedBlock({ ..., actions: [{ label: 'Edit', command: edit }], draw: () => ({ dom, controls: { open } }) })
```

`run` comes back `false` when the command didn't run here (its plugin isn't on, the editor's reading, `when` said no) or your `run` returned `false` (that doesn't hand your chord's key back to the browser, though). A throw counts as run, and it reaches `onError` as `run shout/hello`, the same as a rejected promise.

A chord goes to the first of three owners. One the editor takes everywhere (search's `Mod+F` and `Mod+H`, undo and redo) leaves your plugin out at install. Then the host's `keybindings` beat yours. Then, between two plugins in one editor, the one listed first keeps it and the later one's left out. A key in a block type's `chords` counts as a chord here, except that two plugins' block types may take the same key, each in its own blocks. The editor tells `onError` about each plugin it leaves out.

#### `CommandRun`

```ts
interface CommandRun {
	afterRemoval: boolean;
}
```

The fourth argument a command's `run` gets. `afterRemoval` is true when the editor removed a selection before running the command, text left on the line or not.

A command reads it to skip an "Enter on an empty line" branch of its own: that empty line is the removal's, not the author's.

#### `neverACommand`

```ts
function neverACommand(e: KeyboardEvent): boolean;
```

Whether a keydown can never be a command: one inside a composition, the key that opens one (Chromium and WebKit send that with `isComposing` false, as `Process` or code 229), or a key event naming no key, as Chrome sends when it autofills a field. The editor's own keydown handlers ask it first. Start a keydown handler of your own, a textarea's or an overlay's, with it, so the Enter or Escape someone typing Chinese or Japanese presses to pick a word never runs your command.

```ts
textarea.addEventListener('keydown', (e) => {
	if (neverACommand(e)) return;
	if (e.key === 'Enter') save();
});
```

### Paste rewrites

_(pre-freeze / unstable)_ The recipe: [Paste rewrites](plugin-guide/paste-transforms.md#paste-transforms).

| Export | Role |
| --- | --- |
| `pasteRewrite` | Makes a plugin value's `PasteRewrite` |
| `PasteRewrite` | A rewrite of the whole paste, listed in `Contribution.pasteRewrites`: a `name` unique in the plugin, a `sample` paste it rewrites, and `into(pasted, { editor })`, the Markdown to paste instead (`''` pastes nothing, null keeps it). It reads every paste before the editor reads where it lands, in plugin list order, each reading the paste as the one before left it; never plain text, the editor's own copy or a selection dragged inside the editor, a paste into code (a code block's body, a shown math source), or Markdown a draft, a menu pick or an insert row puts in |
| `blockRewrite` | Makes a plugin value's `BlockRewrite`, so `into` reads `from`'s data |
| `BlockRewrite` | A rewrite of pasted blocks of one type, listed in `Contribution.blockRewrites`: `from`, the block type, and `into(block, { editor, pasted })`, the Markdown for its place (`''` leaves it out, null keeps it); `pasted` is the paste as the whole-paste rewrites left it, which `block`'s positions count in. It runs wherever a paste lands as blocks, after the whole-paste rewrites, never on plain text, one line pasted into text, the editor's own copy or a selection dragged inside the editor, or Markdown a draft, a menu pick or an insert row puts in |

### Paint

_(pre-freeze / unstable)_ View-only annotations over the rendered document. They live outside the bytes, so they reach neither the saved text nor the undo stack. A plugin value paints with `Contribution.paint`, and `paintContainer` for a block holding others; a host lists such a plugin for its own highlights. The recipe and the caching rules: [Decorations](plugin-guide/decorations.md#decorations).

| Export | Role |
| --- | --- |
| `Paint` | What `paint(block, ctx)` hands back, every position in document bytes: a `mark` (a class over `from`..`to`, with `hover`, `activate` and `click` if you want them), a `widget` view at byte `at`, a `replace` view (or an empty span with a `class`) standing in for `from`..`to`, or `block` classes, attributes and a `badge` view on the block itself. A mark's `attrs` land on every rect it paints, `style` too, though the editor's own `left`, `top`, `width` and `height` win. A view gets `{ paint }`, the paint it came from. The editor asks only about blocks on screen and keeps an answer while the block's bytes stay the same, so call `editor.repaint` when something else your paint reads changes, or declare what it reads of the document with `paintDepends` |
| `BlockPaint` | The `block` kind of `Paint`, and all `paintContainer` hands back: `class`, `attrs` and a `badge` view on the block's own element |
| `MarkAt` | What a mark's handlers get: `range`, its bytes in the document as the handler runs, `anchor`, the rect the pointer or the caret is on (put your popup there), `rects`, every rect it paints, and `handler`, which of `hover`, `activate` and `click` it was handed to. `click` runs before the caret lands where the press was, and `event.preventDefault()` keeps the caret where it was |
| `PaintContext` | What `paint` and `paintContainer` get beside the block: `depends`, what `paintDepends` answered for each top-level block (empty without it), never changed after it's handed over, so it can key a cache |

### Caret menus

_(pre-freeze / unstable)_ A list the editor opens under the caret while the author types after a trigger: `#` for a tag, `[[` for a link to another document. A plugin value lists one in `contributes` as `menus` (`menu`, below). The editor owns the session: it notices the typed trigger, holds the arrow keys, Enter, Tab and Escape while a list is up, anchors the list to the typed range, and writes the pick over the trigger and the query as one undo entry. The caret never leaves the document. The recipe: [Recipe: a typed-trigger menu](consumer-guide/recipes.md#recipe-a-typed-trigger-menu).

A menu whose rows read the document (every tag in the note, say) reads `editor.doc` in `rows`, and `editor.selection` says where the query is.

| Export | Role |
| --- | --- |
| [`menu`](#menu) | Make a list your plugin lists in `contributes` as `menus`: it opens when its trigger is typed, and a pick writes nothing until you commit it through the `MenuPick` |
| `CaretMenu` | What `menu` takes: a `label` for screen readers, the `trigger`, `where` it opens (after a space or at a line's start by default, only at a line's start, or anywhere), `accepts(query, { editor })` to close the list on a query that's no longer yours, `rows(query, { editor })`, an optional `view` that draws a row, and `pick(row, pick)` |
| `MenuRow` | The row the editor draws when your menu has no `view`: a `label`, maybe a `detail` and an `icon`, and an `id` that keeps a screen reader on the same row as the query narrows the list (the label does that job without one) |
| `MenuRowProps` | What a menu's `view` gets, at mount and on each `update`: your `row`, whether it's `active`, and the `query` (for highlighting the match) |
| `MenuPick` | A `Draft` over the trigger and the query, with the `trigger`, the `query` and their `range`, plus `write(inline)`, `insertBlock(markdown)` and `run(command, arg?)` |

#### `menu`

```ts
function menu<R>(spec: CaretMenu<R>): CaretMenu<R>;
```

A list under the caret. Picking a row hands it to your `pick` with a `MenuPick`, and nothing is written until you write through it: `write(inline)` swaps the trigger and the query for one line of text, `insertBlock(markdown)` takes them out and drops a block in (below the line, when the line has other text), and `run(command, arg)` takes them out and runs a command at the caret, in the same undo step. A shortcut or a toolbar button opens your menu with `editor.openMenu(menu, query?)`, which types the trigger for the author.

```ts
const mentions = definePlugin({
	name: 'mentions',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		menus: [
			menu<MenuRow>({
				label: 'People',
				trigger: '@',
				rows: (query) => people.filter((p) => p.label.startsWith(query)),
				pick: (row, pick) => void pick.write(`@${row.label}`)
			})
		]
	})
});
// type "@ad", Enter: "@ad" becomes "@Ada", one undo step
```

A pick can wait (a fetch, a dialog). Whatever you write then lands as its own undo step, after the typing that came before it, or comes back refused: `moved` when the author changed the trigger or the query meanwhile, `unloaded` when the host loaded another document. It lands where the query was, wherever the author's caret has wandered off to.

### Selection actions

_(pre-freeze / unstable)_ Rows your plugin offers over a range: what the author selected, or a range you capture around the caret (the misspelled word under it, say). List them in `contributes` as `selectionActions`. They show in the right-click menu, as one row in the selection toolbar where your capture is exactly the selection (its rows open beside it), and wherever you call `editor.openRows`. The editor asks for your rows only when one of those opens, never as the toolbar redraws.

| Export | Role |
| --- | --- |
| `SelectionAction` | One action: a `label`, an `icon`, `lead` to sit first in the right-click menu with a divider after, an optional `capture(editor, selection)` returning the range to act on (or null), `rows(captured)`, an array or a promise of one, and `pending`, the pending row's text while that promise is out ("Loading…" without it) |
| `ActionRow` | One row: a `label`, an `icon`, `disabled`, and `run(draft)` |
| `Captured` | What `rows` is asked about: the range's `text` (its bytes), the `range` in document bytes, the `box` it paints in, measured when you read it (null when it isn't drawn, or runs from one text block into the next), and whether it's `editable` |
| `Icon` | A menu glyph's name, or `{ svg }`, your own markup, drawn as given at the menu's icon size |

```ts
const shout: SelectionAction = {
	label: 'Shout',
	rows: (captured) => [
		{
			label: 'Upper case',
			run: (draft) => draft.replace(captured.range, captured.text.toUpperCase()).commit()
		}
	]
};
// select "def" in "abc def ghi", right-click, Upper case: "abc DEF ghi", one undo step
```

Without `capture`, an action acts on the selection and offers nothing at a bare caret. A promise from `rows` shows one pending row until it settles, and a rejection drops your rows and reaches `onError`. `run` gets a draft whose offsets are the document as the menu opened on it, so `captured.range` still names your text after another write lands elsewhere; one that lands inside it gets your commit refused as `moved`. If it returns a promise the row stays pending and the menu stays open until it settles; close the menu first and the draft's commit comes back refused as `closed`.

`editor.openRows(action, range, anchor, pointer?)` opens the same rows over `range` (captured the way your action says) just under `anchor` if it's a rect or a mark's `at`, or at it if it's a point, taking no focus: what a hover card over a mark calls. The rows stay with their range when the page scrolls. They take ArrowUp, ArrowDown and Enter from the caret, as a right-click menu does, unless `anchor` is the `at` your mark's `hover` was handed: rows a resting pointer opened leave the caret every key but Escape, so typing carries on under them. Pass `at` itself, not `at.anchor`, to get that. It hands back `{ isOpen, close(), takeKeys() }`; `takeKeys()` hands the keys to rows a hover opened, for when the keyboard asks for the same rows (your `activate` on a word whose card shows). Escape or a press elsewhere closes them. `pointer` hears `true` as the pointer comes onto the menu and `false` as it leaves, so a hover card can close once the pointer has left both the card and its word.

### Insert catalogue

_(pre-freeze / unstable)_ The blocks the insert menus offer: the built-in lists, quote, divider, code block and table, then the rows plugins add. Read it as `editor.inserts`, which a host's handle reads too.

| Export | Role |
| --- | --- |
| `InsertRow` | One row: an `id`, a `label`, an `icon`, optional `keywords` a filter should also match, and `insert`, the Markdown, or a function of the word typed after the row (`/table 3x4`, empty when there's none) giving the Markdown and the dim text saying how it read the word. List yours in `contributes` as `inserts`, and an editor shows each as `yourplugin/id`, only where your plugin is on. An icon the menu can't draw, or an id twice, leaves your plugin out |
| `MenuIconName` | The glyph names a menu row can draw |

### Events

_(pre-freeze / unstable)_ What `editor.on(name, listen)` hears. The channel itself: [The plugin unit](plugin-guide.md#the-plugin-unit).

| Export | Role |
| --- | --- |
| `Events` | Event name to what `editor.on` hands its listener: `edit`, `selection`, `focus` (true as focus comes in, false once it has left), `mode`, `theme`, `menu`, `load` (a whole document replaced the last; no `edit` fires for it), `search` and `error` |
| `EditInfo` | The `edit` payload: `op` and its `detail`, the `doc` after the write, its `changes`, a `timestamp`, and the `origin` a host's `applyChanges` or a draft's `commit` was given (`op: 'applyChanges'` is another editor's write). `op` names the operation, and narrowing it narrows `detail` with it. A `detail` with `crossBlock: true` covered more than the block or item it names: a delete over a range, say, or Tab over several list items, which names the first. `changes` is worked out only when you read it, so read it in the listener |
| `Change`, `mapPos` | One change in the document before the write: bytes `from` to `to` gave way to `insert`. Apply a write's changes last first and you have the text after it. Each is cut down to the bytes that differ, so you can send them to another editor as they are (now and then one still spans a few unchanged bytes between two that did, after an undo say). To carry a position of yours through a write (a peer's caret, say), `mapPos(pos, changes, assoc)`, on this entry and the root one, does it: `assoc` 1 puts it after text typed right where it stands, -1 before. Hand it one write's changes at a time, since each write counts its bytes as they stood before it |
| `Selection`, `SelectionInput` | The selection in document bytes (`anchor`, `head`, `from`, `to`, `empty`, the `block` holding the head, and `cells` with table cells selected), and what `editor.select` takes. `editor.selection` stays one object until the next write or selection change. Handed a block or table this editor doesn't place (gone, or read from another editor), `select` selects nothing and resolves false |
| `EditorError` | The `error` payload: a contained failure with its `origin` and context |

### Grammar helpers

_(pre-freeze / unstable)_ From `@voithos-labs/aragonite/plugin/grammar`: the line and whitespace rules GFM reads with, so your grammar agrees with the editor's about where a line ends and what counts as blank.

| Export | Role |
| --- | --- |
| `splitLines`, `ParsedLine` | Split text into lines, each with its text, its ending and its offsets |
| `firstLineEnding`, `LineEnding` | The first line break in some bytes, or `null`: the ending a line you write takes |
| `isBlankText`, `isWhitespaceChar`, `trimWhitespace` | GFM's blank text, whitespace character and `trim()`. A non-breaking space is content to all three |
| `isUnicodeWhitespace` | The whitespace emphasis reads beside a delimiter, a non-breaking space included |
| `htmlBlockTagLineMatcher` | Answers `'open'`, `'close'` or null for one tag name's HTML block line, in every spelling CommonMark passes |
| `escalatedRun` | `escalatedRun(body, marker, minimum)`: how many `` ` ``, `~` or `:` a fence or `:::` block around `body` needs so no line of it closes the block early |

### Small helpers

_(pre-freeze / unstable)_

| Export | Role |
| --- | --- |
| [`renderSourceFallback`](#rendersourcefallback) | The typed source in the code font, with a message on hover: a decent output for a drawing whose renderer is missing or threw |
| `createScanIndex` | Turn a per-block position collector into a "first candidate at or after this offset" lookup (-1 when none), so a recognizer's decline costs one block scan instead of one per trigger |
| `rendered` | `await rendered()` resolves once the editor's render of every state write made before the call is in the DOM. Await it before focusing or measuring what your block's last write drew; Svelte's own `tick()` waits a whole frame in async mode |

#### `renderSourceFallback`

```ts
function renderSourceFallback(source: string, message: string): HTMLElement;
```

Builds the typed source in the code font, with `message` on hover: a decent `missing` or `failed` output for anything drawn from source text. It's neutral, so add your own error color where a failure should look like one (latex does).

```ts
const el = renderSourceFallback('$x^$', 'Expected group after ^');
el.style.color = 'var(--color-error)'; // a span reading `$x^$`, the message in its tooltip
```
