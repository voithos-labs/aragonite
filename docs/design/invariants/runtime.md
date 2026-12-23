# Group 1: runtime checked

The words this catalog leans on, and what the enforcement levels mean, are in [the index](../invariants.md).

These checks run in three kinds of place:

- **The commit primitive**: `invariants/install.ts :: assertCommittedNodes`, invoked from `editor-actions/commit/undo-controller.ts` after each commit's raw rebuild. Anything shaped like "a committed node is coherent" runs here.
- **Bootstrap**: the registration-check flush (`schema/registration-checks.ts`), first at Editor mount via `runStartupInvariantChecks`, then at the next mount or grammar read (`grammarRecords`), never mid-batch, so forward references inside one registration batch stay quiet. Registry completeness (G1.2) checks built-ins only, the one closed set of kinds.
- **Its own machinery**: the guard fires inside the code it protects. One exception: G1.33 fires in the editor root's focus handler (`components/editor-root/focus.svelte.ts`), above every caret entry, so a consumer's own caret component inherits it.

| ID | What stays true | Codes |
| --- | --- | --- |
| G1.1 | A strip container's raw and metadata never go stale against its children and bytes | A·P·N·D |
| G1.2 | Every built-in block kind has a descriptor (its view moved up to G3.15) | A·P |
| G1.3 | _Retired upward_: container-iff-rebuildRaw is now unrepresentable (G3.6) | T |
| G1.4 | No container publishes the undo-history context key | A·L·N |
| G1.5 | Leaf fields on leaves, container fields on containers | A·P·N |
| G1.6 | `cloneMetadata` hands back a genuinely independent copy | A·P |
| G1.7 | Metadata writes that drive raw go through `updateBlockMetadata` | A·N |
| G1.8 | `getContentRange` is well-formed for every kind that has one | A·P·N |
| G1.9 | No mutation writes bytes through a node an undo entry shares | T·A·P·N |
| G1.10 | Opener priorities are unique (an opener's kind always has a descriptor now) | A·N |
| G1.11 | Every keymap chord is unique per kind and names a known command | A·N |
| G1.12 | An opaque container's raw still reparses to its live children and metadata | A·N |
| G1.13 | An opaque `rebuildRaw` is deterministic over committed state | A·N |
| G1.14 | A container with a title row holds it at child 0; a `:::` row is the container's first line | A·N |
| G1.15 | A plugin opener claims at least one line, and its raw matches the lines it consumed | A·N |
| G1.16 | Every coordinate a commit declares is document-absolute | A·N |
| G1.17 | _Retired_: an editor builds its grammar from its own list, so no opener can arrive late | none |
| G1.18 | A container's `reservedChrome` names a registered chrome kind, the one child 0 holds | A·N |
| G1.19 | A commit scope's declared path still resolves to its captured node | A |
| G1.20 | An unshared chain is as deep as the path it was asked for | A |
| G1.21 | A column edit's row scopes are the owned table's own children | A |
| G1.22 | Every index on an unshare path addresses a live child | A |
| G1.23 | `repaint` runs no plugin paint itself; a block asks when it next reads | D |
| G1.24 | _Retired_: kinds declare no per-system answers; the kind kit runs every cell their facts make apply | none |
| G1.25 | Widget-pool acquires happen only inside an open render pass | A·N |
| G1.26 | A fold implies an active reveal, and an open reveal blocks command mutation | A·N |
| G1.27 | `compositionend` lands only inside a composition the surface opened | A·N |
| G1.28 | A code block's render and a painted leaf source carry the block's bytes exactly | A·N |
| G1.29 | A selection endpoint's offset means what its own block's coordinate space says | A·N |
| G1.30 | Every registered kind declares a `mergeRole` from the known set | A·N |
| G1.31 | The inline-construct policy table is coherent and unambiguous | A·N |
| G1.32 | _Retired upward_: a content-start Backspace with no range no longer compiles (G3.10) | T |
| G1.33 | A block the caret is placed in paints at least one position a caret can land on | A·N |
| G1.34 | _Retired_: a split's landing reads the index `splitNode` returned (G4.43) | L |
| G1.35 | A slot that holds exactly one node never takes bytes that reparse to several | A·N |
| G1.36 | A structural change fits the arrays it syncs; ids stay in lockstep with children | A·N |
| G1.37 | _Retired upward_: a context-dependent kind with an opener no longer compiles (G3.10) | T |
| G1.38 | A spliced container raw equals what a full rebuild would write | A·P·N |
| G1.39 | At most one caret the editor draws shows at a time | L |
| G1.40 | Every built-in kind declares its page role and its height estimate | A·N |
| G1.41 | A structural edit keeps the final break as it was (a blank last line keeps its own) | A·P·N |
| G1.42 | A list item's checkbox and blocks are what its reload reads | A·N |
| G1.43 | Reading a commit's landing moves no caret | A·N |
| G1.44 | The document holds a block, and a commit leaves no container it touched empty | A·N |
| G1.45 | A caret landing's focus scrolls nothing | A·N |
| G1.46 | A caret or range the editor puts down leaves no widget selected whole | A·N |
| G1.47 | A windowed child measures into its own block list | A·N |
| G1.52 | The text the editor serves for an unchanged content version is the document | A·N |
| G1.53 | _Retired_: a stale write is refused quietly at the write gate, with nothing left to assert | none |
| G1.54 | A commit's mutation leaves the tree's own top-level array as it found it | A·N |
| G1.55 | A top-level block an edit wrote reads back, on its own, as the tree it holds | A·N |
| G1.58 | An indent key over a range keeps every word it holds, in order | A·N |
| G1.61 | A list move keeps the order its text reads in | A·P·N |
| G1.71 | _Retired_: every key over a range is claimed where typed text lands, so no check says where a command ran | none |
| G1.75 | No selection endpoint the editor writes sits after the `<br>` closing a block | A·N |
| G1.76 | The drawn caret sits on its caret until the caret moves | A |
| G1.77 | The mark hiding the browser's caret is on exactly the editable the drawn caret draws for | A |
| G1.87 | Nothing an editor started before it unmounted writes, reports or reads its tree after | N |
| G1.90 | A plugin component compiled against another Svelte runtime is named as such in dev | N |
| G1.91 | A live removal keeps the marks on the visible characters it keeps | P·N |
| G1.94 | One editor per mount target: a second `createEditor` there before `destroy` warns in dev | A |
| G1.96 | A plugin's widget, decoration or row view mounts once, updates in place, is destroyed once | N |
| G1.97 | A value a Vue app holds in reactive state reaches the editor unwrapped | harness |
| G1.99 | A styled editor resolves the host colors, from the theme stylesheet or the page | A |
| G1.104 | _Retired_: no plugin registers into the process registries; a plugin is a value the `plugins` prop lists | none |
| G1.106 | A range delete takes whole rows from a table it keeps an edge of | A·N |
| G1.110 | A metadata write lands in bytes or is refused: a leaf's, or data its type can't spell | A·N |
| G1.112 | A content write inside a commit leaves its fix-up to the commit | A·N |
| G1.113 | A list item's drawn marker is its own opening bytes | A·P |
| G1.115 | A caret restored inside a widget that can show its source opens the source at that byte | A·N |
| G1.116 | A stopped input recording holds no listener | A |
| G1.117 | A write never splits a CRLF pair into a lone `\r` or a lone `\n` | A·N |
| G1.118 | A list's marker-width counts are what a recount of its items gives | A·N |
| G1.119 | No caret the editor writes sits between a CRLF pair's `\r` and `\n` | A·N |
| G1.121 | A menu asked to close is gone a render later | A·N |
| G1.122 | A built-in metadata read names the kind the node is | A·N |
| G1.128 | A caret key a selected widget passes on leaves the widget first | A·N |
| G1.131 | A landing in reading mode leaves no browser selection in the block it landed in | A·N |
| G1.132 | A Backspace or Delete at a caret the editor decides never reaches `input` undecided | A·N |
| G1.133 | Reading mode leaves one block in the tab order; anything else there is a control | A·N |
| G1.136 | A drawn block that moves or hides the element it was given, or fills its text element | A·N |
| G1.138 | A commit never addresses a container state whose component has unmounted | A·N |
| G1.139 | _Retired upward_: a fix-up's blank lines read back through G1.145 | A·P·N |
| G1.141 | Asking which line a caret at a soft wrap is on leaves the selection's focus where it was | A·N |
| G1.143 | A kind's write rule never deletes bytes outside the written span, but an emptied marker | A·N |
| G1.145 | The blocks a fix-up wrote read back as themselves, blank lines included | A·N |
| G1.147 | _Retired upward_: a drawing gets its text element before `draw` runs, so it can't arrive late | none |
| G1.149 | The editor fills a host with a height on every mount route, and grows in one without | harness |
| G1.150 | A block repaints from its bytes after an input the tree took back | A·N |
| G1.151 | A keystroke written in place leaves no node it wrote shared with an undo entry | A·N |
| G1.152 | _Retired_: its premise was wrong; a fold that keeps its index can still move the leaf's bytes | A |
| G1.154 | A content write's fixed-up window holds the block it wrote | A·N |
| G1.155 | A block's write puts its caret inside the text it writes | A·N |
| G1.156 | An undo or redo leaves the document at its entry's bytes; nothing writes while it installs | A·N |
| G1.158 | A block a commit or a byte splice puts in holds no opener it wrote that a block below would close | A·N |
| G1.159 | The caret writer writes a caret only where something shows it | A·N |
| G1.160 | A widget beside a caret the writer puts down lays out inline | A·N |
| G1.161 | A typed letter the editor leaves to the browser lands at its caret | A·N |
| G1.163 | A caret key the editor decided leaves the selection it wrote | A·N |
| G1.165 | _Retired upward_: a container's chords run from the block they're pressed in, so no element needs marking | A·N |
| G1.166 | A plugin installs into the copy of the editor that defined it | A·N |
| G1.167 | _Retired_: the `setup` plugin kits left `/testing`; `check` holds a plugin value | none |
| G1.168 | A key or a composition over a selection in live mode is written by the editor, never left to the browser | A·N |
| G1.169 | While a finger's range is the editor's, the DOM holds only a caret | A·N |
| G1.170 | The editor owns a range inside one block only when a finger's press made it | A·N |
| G1.171 | A copy into or out of a container reads back inside it, its markers on every line it holds | harness·P |
| G1.174 | A block writes a typed character only while the editor owns no range | A·N |
| G1.175 | The right-click menu opens over the selection only while one is held | A·N |
| G1.178 | A text end inside a table cell pairs only with an end in that same cell | A·N |
| G1.187 | A range across blocks paints a box over exactly the blocks whose bytes a copy of it takes | harness·P |
| G1.188 | _Retired upward_: the removal is the range-edit core's, so a cut writes what it takes (G1.199) | harness |
| G1.189 | An undo or redo puts back no block read under a grammar the editor no longer reads | A·N |
| G1.190 | While a draft is open, every write tells it everything the write changed | A·N |
| G1.191 | A marked line shape's `reads` takes the markers it writes whole | A·N |
| G1.192 | One block type name reads the same facts in every editor running it | A·N |
| G1.199 | Every route that removes a range, or a block whole, leaves the range-edit core's bytes, in one undo step | harness |
| G1.200 | Every removal route leaves the caret where the range-edit core puts it | harness |
| G1.201 | A byte splice inside a container reads only children whose old bytes read back as themselves | A·N |
| G1.203 | Paint a block can't hold is left out with a dev warning, never drawn somewhere else | A·N |
| G1.205 | A painted mark covers the document bytes it was painted at, and its handlers read those bytes back | N |
| G1.206 | A write that replaced no link definition leaves the definitions as they were | A·N |
| G1.207 | A container's text has its bytes under whatever marker its line shape states | harness |
| G1.208 | A widget selected whole in the focused block leaves the browser a collapsed caret there | A·N |
| G1.209 | The bytes the editor keeps for its top-level blocks are the document's | A·N |
| G1.210 | A range edit reads a container line's markers through the line shapes the parser reads | harness |
| G1.211 | A write started while another is open writes nothing | A·L·N |
| G1.212 | A range read as bytes spans every block its coverage holds whole | A·N·P |
| G1.213 | Every paste route leaves the range-edit core's bytes and caret, by the commit its answer calls for | harness |
| G1.214 | A block a keystroke wrote in place reads back with the blocks flush around it | A·N |
| G1.218 | A paste or a removal leaves the range-edit core's answer, whichever commit took it | A·N |
| G1.219 | Bytes read off the kept record are compared with the tree before they leave it | A·N·P |
| G1.220 | A fold of the chain rebuild spells the lines its list spelled before it | A·N |
| G1.223 | _Retired_: a line break over a range runs where the core puts it, so no check says where it landed | none |
| G1.229 | One plugin mark or marker side name reads the same row in every editor running it | A·N |
| G1.230 | The answers a surface's `depends` keeps equal asking every top-level block again | A·N |
| G1.233 | `check` runs every check over every sample of everything a plugin value lists; an excuse that doesn't stand, or a dev warning, fails it | harness·N |
| G1.237 | A keystroke that made an ancestor read again finds the leaf's byte in it | A·N |
| G1.245 | A closed container's body holds no collapsed caret | A·N |
| G1.246 | A drawing's save lands before the undo reads its step, and nothing lands once it has | A·N |
| G1.252 | A press that starts inside a block type's drawing reaches the editor's own handlers | A·N |
| G1.262 | A call that writes answers busy while the editor asks a plugin for an answer | A·N |
| G1.265 | A `spellcheck` option that isn't a boolean warns | A |
| G1.279 | While the editor holds a range, the block text or hidden input that has focus holds the page's caret | A·N |
| G1.280 | A caret the editor puts back leaves focus inside the block it was put in | A·N |
| G1.281 | A key over a range across blocks takes its end into another block only from its block's edge | A·N |
| G1.284 | The find bar's kept matches equal a fresh scan of the document | A·N |
| G1.301 | The plain list the editor keeps of its top-level blocks holds the tree's own nodes | A·N |
| G1.303 | A write never leaves a hard break with no line after it | A·N |
| G1.311 | A caret landing on a dropped break's open line opens it again | A·N |
| G1.321 | Every route over a range inside one block leaves one answer | harness |
| G1.329 | A table left under a paragraph lands as a heading or a fence does there | harness |
| G1.337 | A container's height table keeps a child past a write only where its bytes stand | A·N |
| G1.351 | No local `edit` is heard while a peer's change waits | A·N |
| G1.358 | An undo or redo of an entry with a trail leaves the text before it with the trail's step undone | A·N |
| G1.377 | A block the tree no longer holds at its path writes nothing to its old place | A·N |
| G1.432 | A split never leaves a heading that had text as an empty heading above the cut | A·N |
| G4.371 | A block a plugin holds answers only where its node stands, and loses it only where a write said it changed | A·N |

### The entries

**G1.1 · Container raw not stale.** A strip container's bytes reparse to one block whose stripped inner bytes equal `serialize(children)`, with the metadata at every depth that reparse gives (G1.12's compare, `metadata-parity.ts`); a key written through `updateBlockMetadata` for its own sake fires. Keep it byte-level: a tree compare false-fires on every empty list item and trailing blank `>`. Grids are exempt; opaque containers are G1.12's and G1.13's. `checkStaleRaw` (`node-shape.ts`) · commit primitive · `stale-raw.test.ts`, `strip-stale-metadata.test.ts`.

**G1.2 · Registry completeness.** Every `BlockKind` resolves to a descriptor, the kinds enumerated from the union-derived manifest (`core/nodes.ts :: BLOCK_KIND_TABLE`, `ALL_BLOCK_KINDS`). Predicate `checkRegistryCompleteness` (`registry.ts`) · bootstrap · `registry.test.ts`.

**G1.4 · No container history context.** No container `setContext`s `HISTORY_KEY`. Predicate `checkNoContainerHistoryKey` (`context-keys.ts`) · run in `editor-actions/nested/nested-actions.ts :: setNestedActionsContexts` · `context-keys.test.ts`, `lint/file-rules.test.ts`.

**G1.5 · Category and field legality.** Leaf fields appear only on leaves, container fields only on containers, and a wrap-less container carries no `innerPrefix`. Predicate `checkCategoryFields` (`node-shape.ts`) · commit primitive · `category-fields.test.ts`.

**G1.6 · Clone-safe metadata.** A kind's `cloneMetadata` returns a copy that's safe to mutate independently, checked at both places a node is copied: `tree-operations/clone.ts :: cloneNode` and `tree-operations/unshare.ts :: copyNode`. Predicate `checkCloneSafeMetadata` (`node-shape.ts`) · `clone-safe-metadata.test.ts`.

**G1.7 · Metadata writes route through `updateBlockMetadata`.** No predicate of its own; the rule is enforced by routing. `editor-actions/block-edit-core.ts :: updateBlockMetadata` rebuilds raw after the merge, and both factories delegate to the shared core, so metadata and bytes can't drift apart. A leaf has no rebuild, so the core refuses it, and a `:::` type's name is written into its opening line (G1.110). G1.1 is the runtime backstop for a bypass. Test `test/editor-actions/update-block-metadata.test.ts`.

**G1.8 · Well-formed content ranges.** `getContentRange` is well-formed for every kind that has one: the prose kinds, plus any non-prose kind declaring its own (the directive leaf does), because the range is consumed without asking `supportsInline` first. Predicate `checkContentRange` (`descriptor.ts`) · commit primitive · `descriptor.test.ts`.

**G1.9 · Snapshot aliasing.** No mutation writes bytes through a node an undo entry shares; moving one is fine. Readers and plugins hold bytes-readonly views (G3.8, G4.13), and a writer copies the path first (`tree-operations/unshare.ts`); only the table rebuild writes a child's bytes, to a row already copied. G1.209 leans on it to find a block written in place. Dev hashes every node's bytes and compares each pushed list with the tree's. `checkSnapshotIntegrity` · `snapshot-integrity.test.ts`, `undo-restoration.property.test.ts`, `grammar-restore.test.ts`; a throwing commit is G2.17.

**G1.10 · Unique opener priorities.** No two openers share a priority: a tie still dispatches by kind name, but it's almost always a mistake. Predicate `checkOpenerRegistry` (`registry.ts`) · bootstrap · `opener-registry.test.ts`.

**G1.11 · Keymap coherence.** Every keymap chord names a known command id, and chords are unique per kind. A malformed chord throws earlier, where the kind is stored, in every build; the command check waits for bootstrap because a kind can be stored before the command its keymap binds. Predicate `checkKeymapCoherence` (`registry.ts`) · bootstrap · `keymap-coherence.test.ts`.

**G1.12 · Opaque container raw not stale.** An opaque container's raw reparses to children that byte-match the live ones (chrome compared by position for `reservedChrome` declarers), every metadata key equal (`metadata-parity.ts`), so a rebuild that skips the re-read fires at the next commit. Raw no longer reading as one block of its kind fires for a kind with an opener or directive, and is skipped otherwise. `checkOpaqueStaleRaw` (`node-shape.ts`) · commit primitive · `opaque-contract.test.ts`, `opaque-stale-raw-directive.test.ts`, `opaque-stale-metadata.test.ts`.

**G1.13 · Opaque rebuild determinism.** An opaque container's writer (its line shape's, or its own `rebuildRaw`) is deterministic over committed state, checked probe-vs-probe: run it twice, require the same bytes. Predicate `checkOpaqueRebuildDeterminism` (`node-shape.ts`) · commit primitive · `opaque-rebuild-determinism.test.ts`.

**G1.14 · Reserved-chrome slot.** A container with a title row holds a leaf of the row's kind at child 0: the kind its `reservedChrome` declares, or `directiveOpenerLine` for a `:::` container, whose row must also hold the container's first line byte for byte. Other kinds are exempt. Predicate `checkReservedChromeSlot` (`node-shape.ts`) · commit primitive · `reserved-chrome-slot.test.ts`.

**G1.15 · Opener return trust.** An opener claims at least one line (`consumed >= 1`). A return claiming none is **declined in every build** (the line falls through to the next opener) and warns `opener-advance`. The returned `node.raw` must byte-match the consumed lines, else `opener-raw` warns, since serialize reads `raw` only and the drift breaks round-trip. Inline guards, module-private to `core/parser.ts`, driven through `parse()` in `test/core/parser-opener-guards.test.ts`.

**G1.16 · Commit paths are document-absolute** (`commit-path-dialect`). Every coordinate a commit declares (`op.eventPath`, `snapshot.path`) resolves from the document root, prefix by prefix; the final index may name the one-past-end insert slot (append-shaped ops). Predicate `checkCommitPathAddressable` (`commit-paths.ts`) · commit primitive, before the mutation, via `invariants/install.ts :: assertCommitPaths` · `commit-paths.test.ts`.

**G1.17 · Retired.** A plugin's block types join the grammar of the editor that lists it when that editor builds it, so a document never meets an opener registered after it was parsed. Only a suite's own kind could still register late.

**G1.18 · Reserved-chrome coherence.** The chrome kind a container's `reservedChrome` names is registered (a container type's `title` does that, view included, G3.15) and is the row child 0 holds, so a `:::` container, whose row is its opener line, can only name `directiveOpenerLine`. The bootstrap counterpart to G1.14's per-commit slot check. Predicate `checkReservedChromeCoherence` (`registry.ts`) · bootstrap · `reserved-chrome-coherence.test.ts`, `test/schema/registration-checks.test.ts`.

**G1.19 · Multi-scope commit path.** A scope's declared path still resolves to its captured node, checked over all scopes _before_ any spine is copied, since a stale-but-in-range path would copy and rebuild the wrong spine. Inline closure, watcher-netted. In `editor-actions/commit/structural-commit.ts`.

**G1.20 · Unshared-spine depth.** The chain the keystroke's in-place write copies is as deep as the leaf path it was given; a short chain means the write would change a node it doesn't own, so it writes nothing. Inline closure, watcher-netted. In `editor-actions/commit/leaf-commit.ts`.

**G1.21 · Column-scope alignment.** Each row scope in a column edit IS the corresponding child of the owned table, so the id/ref sync lands on the rows the splice actually walked. Its tag is `column-scope-alignment`. Inline closure, watcher-netted. In `editor-actions/table-context.ts`.

**G1.22 · Unshare path in range.** Every index on an unshare path addresses a live child; an out-of-range index silently truncates the chain. Inline closure, watcher-netted. In `tree-operations/unshare.ts :: ensureUnsharedPath`.

**G1.23 · Repaint runs no plugin code.** `editor.repaint()` only marks the blocks to ask again; each asks its paint when it next reads it. So a repaint from an `edit` listener, which runs inside the commit that announced it, runs no plugin code there, and a paint never reads a write still in progress. `decorations/plugin-paint.svelte.ts :: repaint` · `plugin-paint.svelte.test.ts`.

**G1.24 · Retired.** The per-system answers it checked are gone from the descriptor. The kind kit (`testing/kind-conformance.ts`) runs every cell a kind's descriptor and fixture make apply, and fails a sample that doesn't open with its kind.

**G1.25 · Widget-pool pass bracket.** Inline widgets (the rendered stand-ins for inline constructs) are recycled through a pool, one bracket per render pass: every `acquire` sits inside an open `beginPass`/`sweep` bracket, `beginPass` never opens over an unswept pass, and `sweep` never closes one that isn't open. Outside a bracket, byte-identical duplicate widgets can't be told apart. Predicate `checkPoolBracket` (`inline-transitions.ts`) · run in `components/blocks/widget-portal.ts` · `inline-transitions.test.ts`, `test/blocks/widget-portal-bracket.test.ts`.

**G1.26 · Reveal transition legality.** A reveal swaps an inline widget for its source; a close swaps back. A close needs a reveal (`closeShownSource`): a fire is a caller that skipped its pre-guard. A command or a selection's removal can't mutate during one (`command-during-reveal`): a fire is a route that skipped closing. `startReveal` isn't re-entered in its own microtask, and the source length holds at entry. A blur with no reveal or in a cross-block range is silent. `widget-interaction.ts`, `inline-commands.ts`, `surface-write.ts`, `reveal-source.ts` · `widget-reveal-transitions.test.ts`.

**G1.27 · Composition window.** `compositionend` lands only inside a composition the surface opened, at its start or, when a range across blocks claimed the start, at its first composed character (a claimed start that ends with no run pairs too). An unpaired end means `compositionend` was wired without `compositionstart`. The tracker's `end` answers it (`browser/composition.ts`); predicate `checkCompositionEndPaired` (`inline-transitions.ts`), run in `editable-surface.ts :: onCompositionEnd` · `inline-transitions.test.ts`, `editable-surface-composition.test.ts`.

**G1.28 · Rendered text fidelity.** A code block's drawn element carries its bytes exactly (`textContent === trimTrailingLineEnding(raw)`), since `template.innerHTML` can drop a byte (U+0000, say) the next keystroke reads back. A painted editable-leaf source, from any plugin, is held to the same, since blur commits its `textContent`. `checkRenderedTextFidelity` · in `drawCodeBlock` and `paintSource` · `render-fidelity.test.ts`, `editable-leaf-painted-fidelity.test.ts`.

**G1.29 · Selection endpoint coordinates.** An endpoint's offset is in its own block's space. On a table it's a cell index flagged `cellCoordinate: true` at every point, corners too; readers trust the flag, so a bare offset makes copy slice the table as text. A cell index on a cell-less block fires; any other endpoint sits in its raw, at an end for a childless `whole-block` kind. `clampCellIndex` clamps, and `countsCells` says which blocks count cells. `selection-endpoints.ts` · `enterCrossBlock`, `extendFocus` · `selection-endpoint-coordinates.test.ts`.

**G1.30 · Merge-role vocabulary.** Every registered kind declares a `mergeRole` from the known set; an unknown role makes the merge dispatcher fall through silently on every gesture that reaches the kind. Predicate `checkMergeRoleVocabulary` (`registry.ts`) · bootstrap · `category-fields.test.ts`.

**G1.31 · Inline-construct policy coherence.** Each policy row (how an inline kind splits, unwraps, reveals) names a kind the inline vocabulary holds (a typo silently keeps the defaults), gives the `close-and-reopen` split and the empty auto-unwrap only to a revealable kind, and claims a nesting rank and command no other mark row does; a plugin row can't take a built-in command id. Checked at mount, once the hooks load. `checkInlineConstructPolicy` · `runStartupInvariantChecks` · `inline-construct-policy-coherence.test.ts`, `inline-construct-policy.test.ts`.

**G1.33 · The caret can land.** In a mode that hides markers and edits (live, preview-inline), a block holding the caret has a spot a caret shows at, read by G1.159's own check at its start; one that's all hidden markers takes the next key between `display:none` spans. Built-ins hold by construction (`docs/design/live-mode.md` § 4.1). It fires from the root's `focusin`, so a caret no writer placed (a consumer's own component) is covered. `checkCaretCanLand` · `editor-root/focus.svelte.ts` · `caret-can-land.test.ts`, `caret-can-land-placements.test.ts`.

**G1.35 · Single-node sink.** A slot that installs exactly one node never installs bytes that reparse to several (bytes arriving plural are fine). Every join (Backspace, Delete, the list-item merge) writes through `joinIntoLeaf`, which refuses a join whose bytes read as two blocks: nothing changes, and the caret moves across the boundary instead. Predicate `checkSingleNodeSink` (`single-node-sink.ts`) · `tree-operations/node-ops.ts :: mergedLeafFor` · `test/tree-operations/merge-multi-block-refusal.test.ts`.

**G1.36 · Structural-descriptor coherence.** A `StructuralChange` (a splice's record for the id and ref arrays) fits its array, and a commit leaves one id and one `childSpans` pair per child at every depth, a list's pairs where its items' bytes sit. It's checked where applied and where the commit publishes ids (a record can fit and name the wrong window) and, over the whole document, at e2e teardown. `applyStructuralChangeToIdsRefs`, `assertCommittedNodes` · `structural-descriptor.test.ts`, `child-spans.test.ts`, `cross-block-delete-seam-fold.test.ts`, `child-id-parity.test.ts`.

**G1.38 · Faithful container splices** (`child-spans-faithful`). After every one-region splice, dev re-derives the container raw on a scratch node and, on a difference, names the kind and refuses the splice for the full rebuild. Code moving bytes beside the spliced child (a separator the fix-up retires, a borrowed wrap slot) retires the spans itself in `schema/child-spans.ts`; this is the backstop, and the only guard seeing a stale container raw between commits. `spliceIsFaithful` there · `child-spans.test.ts`, `child-spans-settle.test.ts`, `child-spans.property.test.ts`.

**G1.39 · One synthetic caret.** Beside a non-editable inline widget and at a gap between blocks the browser draws no caret, so the editor draws one, and at most one shows. That holds by construction: the drawn caret is one element per editor that each paint moves into the host it draws in, so an unmounting block takes nothing with it, and a paint reads a widget edge only through the focused editable's owner, which an unmounted block can't be. `caret/drawn-caret.svelte.ts` · G4.141's and G4.144's scans · `e2e/tests/blocks/image/caret-synthetic-indicator.spec.ts`.

**G1.40 · Built-in presentation facts** (`builtin-presentation-facts`). A plugin kind may leave `pageRole` and `estimateHeight` out and take the defaults; a built-in must declare both, so nobody gets the defaults without deciding to. Predicate `checkBuiltinPresentationFacts` (`registry.ts`) · bootstrap · `test/invariants/builtin-presentation-facts.test.ts`.

**G1.41 · The open last line** (`last-line-kept`). Only the document's last line may lack a line ending, and a structural edit keeps that as it found it unless the new last line is blank. The check fails an open file that gained a break on a text line, a closed one that lost it, and an unended line above the last at any depth, read off the bytes; an empty document has no last line to keep. The commit owns the rule (`fix-up/last-line.ts`); no edit writes the tail by hand (G4.258). `checkLastLineKept` · `last-line-kept.test.ts`, `open-last-line.test.ts`, `open-last-line.property.test.ts`.

**G1.42 · A list item's checkbox and blocks say what its reload reads** (`task-marker-slot`). The checkbox is item metadata, but a write changes the block behind it, so both must match a reload: a heading behind a checkbox (`- [ ] # b` read plain) fails, and so does a plain item whose text now opens `[ ] `. Write an item's first slot through `writeKeepingTaskMarker` (G4.82); a block replacing a to-do's text gives the box up only where the bare bullet holds it (`landAtTaskStart`). An empty item is G1.44's. `checkTaskMarkerSlot` · the commit · `task-marker-slot.test.ts`.

**G1.43 · A landing is a value** (`landing-is-a-value`). A commit's `landing` says where the caret goes and places nothing; the commit puts the caret down once its render is in the DOM, through the one caret landing (`selection/caret-landing.ts`). A landing read that moved focus or the selection fails here. Predicate `invariants/landing-value.ts :: checkLandingIsAValue` · run by `editor-actions/commit/undo-controller.ts` · `test/invariants/landing-value.test.ts`.

**G1.44 · The document keeps a block** (`keeps-a-block`). A structural commit never leaves the document, or a container it touched, with no children, unless the kind holds none on purpose (a diagram; `mustHoldChild`). The commit gives an emptied document one empty paragraph (`keepOneBlock`), and a block delete emptying a container removes it (`removeEmptiedContainer`), so this fires for a new route that skips both. `checkKeepsABlock` · both commit branches in `undo-controller.ts` · `keeps-a-block.test.ts`, `document-keeps-a-block.test.ts`.

**G1.45 · A landing's focus scrolls nothing** (`landing-focus-scrolls-nothing`). The caret landing's reveal is the one scroll a landing makes, through the scroll owner, so a focus call without `preventScroll` that moved the scroll position fails here. Predicate `invariants/landing-focus-scroll.ts :: checkLandingFocusScrollsNothing` · run by `selection/caret-landing.ts` · `test/selection/caret-landing.test.ts`; G4.91 is the source half.

**G1.46 · A placed caret leaves no widget selected** (`placement-ends-widget`). Once a block's `focus`, a range in one block or a restore puts its caret down, no inline widget is still selected whole, or it would look selected while keys go to the caret. `placeCaret`, `selectInBlock` and `applySelectionToDom` check it inside their batch. Predicate `checkPlacementEndsWidget` · `place-caret.ts`, `native-bridge.ts` · `placement-ends-widget.test.ts`; G4.94 is the source half.

**G1.47 · A child measures into its own list** (`measures-in-own-list`). Each block list gives its direct children one measure channel, which they join through `useMeasuredChild` with their own path. The channel refuses any other path: a list item calling the hook after providing its own inner list would put its height in a table that doesn't index it. Predicate `isOwnChild` · `use-container-windowing.svelte.ts` · `measured-child-routes.svelte.test.ts`; G4.97 is the source half.

**G1.52 · The cached text is the document** (`current-source`). The text is serialized once per content version, and a `source` prop write is compared with that string, so a write that skips the version bump (G4.52) reports text the editor no longer holds. A read inside a write serializes afresh. In dev the first reuse of a version's text re-serializes and compares, except with the perf instruments armed and in the `source` swap compare, which an echoing host hits every keystroke. `invariants/current-source.ts` · `commit/current-source.ts :: createCurrentSource` · `current-source.test.ts`.

**G1.54 · The tree's top-level array comes back untouched** (`top-level-untouched`). A commit with the document among its scopes hands its mutation a copy of the top-level array and installs it at publish, so a write to the tree's own array is thrown away; the commit fails when that array was replaced or written (not with the perf instruments armed). Predicate `checkTopLevelUntouched` · `structural-commit.ts` · `top-level-untouched.test.ts`, `top-level-splice-writes.test.ts`.

**G1.55 · A written block reads back as itself** (`reads-back`). After a keystroke's rebuild and every commit, dev reads each top-level block the edit names alone, as a file opens (`readAsOpened`, so a bare `- ` keeps its empty paragraph), and compares kinds, child counts and metadata: a dropped space that re-nests a list fails. A splice's window reads with its neighbours, out to the blank lines around it, or to the far end around an unclosed opener. Skipped: a top-level keystroke, anything over 16K characters, perf runs. `checkRunReadsBack` · `commit-frame.ts` · `reads-back.test.ts`.

**G1.58 · An indent key over a range keeps every word, in order** (`range-indent-keeps-text`). Tab, Shift+Tab or a rebound indent key over a range moves list items or shifts code lines, and nothing else. After each press dev compares the spanned blocks' leaf text (`leafTexts`, shared with G1.61), whitespace aside: a renumbered marker or an added tab passes, a lost or moved word fails. `checkIndentKeepsText` · `range-indent.ts` · `range-indent-keeps-text.test.ts`.

**G1.61 · A list move keeps the order** (`list-move-keeps-order`). Every nest, lift, unwrap and merge that moves blocks between list levels (a caret's Tab or Shift+Tab, Backspace at a sublist's start or on a first item, Enter in an empty item) keeps the list's leaf text in order, read as G1.58 reads it. A merge reads only the two lines it joins, since a live join can drop markers. `checkListMoveKeepsOrder`, run by `keeping-order.ts` · `item-moves.ts`, `item-partition.ts` (G4.123), `unwrap-merge.ts` · `list-move-keeps-order.test.ts`, `indent-keeps-order.property.test.ts`.

**G1.71 · Retired.** A key over a range is claimed where typed text lands, so the removal's landing block and the block the command ran in can't differ, and the predicate that compared their kinds went.

**G1.75 · The caret goes before a block's closing `<br>`** (`caret-before-break`). An empty editable holds one `<br>`, and so does a block whose content ends on a picture (the anchor its line's text height comes from). A caret looks the same on either side, but after an empty block's, Chromium drops a composition after its first update, losing or doubling the text. Every caret and range the editor writes passes `browser/caret-writer.ts :: writeSelection`, which checks both ends in dev (G4.270 keeps every selection write there). `checkCaretBeforeBreak` · `caret-before-break.test.ts`.

**G1.76 · The drawn caret agrees** (`drawn-caret-agrees`). At a `selectionchange` with no paint pending, a caret still where the last paint drew it must measure within a pixel of the bar. A fire means something moved the caret's line without writing the caret: call `EditorServices.drawnCaret.request()` where that happens (a late font or picture already asks). Skipped: a typed key, click or press (each asks for a paint), a reflow, a code chip's stop. `checkDrawnCaretAgrees` · `drawn-caret.svelte.ts` · the e2e invariant watcher, `drawn-caret.spec.ts`.

**G1.77 · One caret showing** (`one-caret-showing`). After every paint, `data-caret-drawn` (which hides the browser's caret) sits on exactly the editable the bar draws for, and none while it draws nothing. A press whose click will move the caret (beside a widget, in a marker prefix) sets it early, so the browser's caret doesn't flash. It's an attribute because Svelte rewrites an editable's whole class list when its kind changes. Predicate `checkOneCaretShowing` · after each paint in `drawn-caret.svelte.ts` · `drawn-caret.spec.ts` (`caretsShowing` in every row).

**G1.87 · Nothing outlives the unmount.** Unmounting ends the document in place, so a write still in flight (an `insertMarkdown` awaiting its render, a paste awaiting its clipboard) is refused quietly at the write gate, like one for a swapped-out document. Events go quiet at once, and a caret landing stops at its next await. Nothing is asserted, since unmounting mid-write is ordinary. `admitsWrite`, `document-stamp.ts :: end`, `child-list.ts :: descendTo` · `destroy-mid-write.test.ts`, `document-stamp.test.ts`, `child-list.test.ts`, `caret-landing.test.ts`.

**G1.90 · A foreign Svelte runtime is named.** A plugin component compiled against a second copy of Svelte (a precompiled plugin on the prebuilt build, say) fails the moment the editor mounts it. Every route mounting one (the block's error boundary, `mountPluginView`, the inline menu's row boundary) asks `isForeignRuntimeError`, warns `foreign-runtime` in dev and names the cause in the block's notice; G4.178 holds new routes to it. The match reads the message, so a plugin's own `undefined.call` can match too. `foreign-runtime.test.ts` mounts on a second runtime.

**G1.91 · A live removal keeps the marks it keeps.** A live-mode delete, cut or typed-over range that cuts a format run closes it before the cut and reopens it after, so each kept character keeps its marks, checked against each side's render. Where no spelling can close the run (the closer would touch a run of its own character), it drops the run: the text may lose a mark, never gain one the literal join wouldn't. `live-join.ts :: cleanLiveJoinSeam` · `live-seam.property.test.ts` (the drop held to a small share), `live-gesture-fuzz.property.test.ts`, `live-join.test.ts`.

**G1.94 · One editor per target.** A wrapper that skips `destroy` on unmount stacks a second editor in the same element, and React's StrictMode (which mounts every component twice in dev) shows it at once. `createEditor` remembers which targets hold an editor it hasn't destroyed and warns `target-occupied` in dev on a second mount there. `editor-root/create-editor.test.ts`.

**G1.96 · One lifecycle for every plugin view.** Inline widgets, decoration widgets and badges, and menu rows are each a `PluginView` mounted through `mountPluginView`: mounted once, updated through `update`, destroyed once. A throw is reported once, the view is never called again, and the slot draws its fallback. A pooled widget or badge that stays put mounts nothing new, and one showing its source stays alive undrawn; a decoration widget is drawn afresh with its block, so a throwing one reports per rebuild. `lifecycle.test.ts`, `failure.test.ts`; G4.186 holds routes to it.

**G1.97 · Vue hands over the real object.** A value a Vue app keeps in `ref` or `reactive` reaches a component as a proxy, and the editor keeps a plugin by identity, so a proxied plugin would count as a second plugin of the same name. The Vue wrapper's one options builder passes every option through `toRaw`, each `plugins` entry and the plugin inside it too, since a plain list built from reactive state still holds proxies. The adapter suite's `vue.spec.ts` mounts editors sharing a plugin out of reactive state and fails on the `plugin-install` warning.

**G1.99 · The host colors resolve.** A host color read inside the editor carries no fallback (G4.189), since `editor.css` resolves each to the page's value or the `editor-theme.css` palette, so an app that forgets the theme stylesheet on a colorless page gets menus painted with none. A mounting editor with its stylesheet applied checks that `--md-color-bg` resolves on its root, and warns `invariant:host-colors-resolve`, naming the import, when it doesn't. `invariants/theme-stylesheet.ts`; `e2e/tests/theme-stylesheet.spec.ts`.

**G1.104 · Retired.** A plugin is a value an editor's `plugins` prop lists, so nothing outside the editor's own code registers into the process registries; the dev-server duplicate rule it carried stays in `schema/register-once.ts` (`register-once-dev-server.test.ts`).

**G1.106 · A kept table edge loses whole rows.** A selection that starts or ends inside a table and runs past it deletes whole rows of that table, never part of one. `coverRange` in `selection/range-coverage.ts` snaps both ends to a row's edge first. If a run that splits a row still shows up (only an end that skipped the snap could hand one over), `rangeCoverage` warns `invariant:kept-table-edge`. `test/selection/range-coverage.test.ts`.

**G1.110 · A metadata write lands in bytes or not at all.** A leaf's metadata is what its opener reads (a heading's level), and a `:::` type's data is the name its opening line spells. `updateBlockMetadata` writes that name into the line through the type's `writeData`, and refuses a leaf, or data the writer can't spell, before writing (no bytes, no undo entry, no edit event); dev warns `invariant:metadata-without-rebuild`, and every build reports an `error` event (`origin: 'commit'`). `update-block-metadata.test.ts`, `closable.svelte.test.ts`.

**G1.112 · One fix-up per list.** A commit fixes up (`fixUpEdit`) each list it wrote once, so a mutation writes through its scope's `writeLeaf`, which fixes up its slot as it lands and leaves the rest to the commit (the check skips those lists). One using `updateNodeContent` on its scope's body gets it twice, and dev warns `invariant:settle-once`. Unseen: two edits calling a separator helper by hand (codebase-map § Blank lines and separators). `settle-once.test.ts`, `settle-passes.test.ts`.

**G1.113 · The marker is the item's bytes.** A list item draws its marker in a cell of its own, built from its metadata, and source mode shows that cell as the item's first bytes, so its text must be what the item's raw opens with, past up to three spaces of indent. A rewrite that moves the metadata without the bytes would show a marker the file doesn't hold. The item checks each time it builds the cell (`invariants/item-marker-bytes.ts`), and dev warns `invariant:item-marker-bytes`. `test/invariants/item-marker-bytes.test.ts`, over generated documents too.

**G1.115 · A caret inside a source-showing widget stays put** (`widget-caret-landing`). An edit or arrival putting the caret strictly inside a `revealSource` widget (a `#` typed before `few` makes a tag of it) opens its source with the caret at that byte, or the next key types after the widget. Both prose blocks place such a caret through `restoreCaret` (after an edit, via `parkCaret`, on undo, redo or a host's `select`); a rebuild's carried caret predates the edit and opens nothing. One off its byte must sit at a sourceless widget. `checkWidgetCaretLanding`; G4.211 covers every kind.

**G1.116 · A stopped recording listens to nothing** (`recorder-listener-after-stop`). An input recording's listeners on the editor root and `document` all take one abort signal, which `stop()` and the editor's teardown abort, so recording costs nothing once it ends. A listener added without the signal would run after the stop; the recorder warns when one does. `debug/input-recorder.ts` · `input-recorder.test.ts`.

**G1.117 · A CRLF pair stays whole** (`line-ending-pairs`). WebKit and Firefox stop a caret between a line's `\r` and `\n`. The DOM-to-raw read rounds a position inside a pair to before it (`domTextOffsetAtNode`), the editor's delete takes a pair whole, and the read-back moves an edit inside one before it (`keepLineEndingPairs`), as `canonicalizeCaret` does a caret. Any other write (a tree op, a plugin rule) warns after its commit or in-place keystroke if a pair went while a lone `\r` or `\n` came. `checkLineEndingPairsKept` · `line-ending-pairs.test.ts`.

**G1.118 · A list's marker counts match its items** (`list-marker-widths`). The list node counts the items opening with a marker of each width, for the marker column (G4.215), and only the parse and the list's rebuild write them. At G1.55's moments and size limit, dev recounts every list in the blocks an edit wrote and fails absent or wrong counts, the trace of a route that changes items without rebuilding the list. A failed commit restores them with its bytes (`commit-rollback-bytes.test.ts`). `checkListMarkerWidths` · `list-marker-widths.test.ts`.

**G1.119 · No caret inside a CRLF pair** (`caret-in-line-ending-pair`). A caret written between `\r` and `\n` would edit inside the pair in WebKit and Firefox, so every selection write checks both endpoints. Arrows cross a pair in one press (`caret/caret-motion.ts` :: `motionTarget`), and a Shift+Arrow moves an anchor the browser parked inside one to before it (`extendSelectionToRaw`), and so does a landing whose caret an edit named inside one (`selection/caret-target.ts` :: `caretTargetFor`). `checkCaretOutsideLineEndingPair` · `line-ending-pairs.test.ts`.

**G1.121 · A menu asked to close is gone** (`menu-closes`). Each menu closes through its own callback, so one that ignores a cause (an Escape, a press outside) would stay on screen after the editor closed it. A render after the menu presence asks, dev checks the menu unmounted. `checkMenuClosed` · `menu-presence.test.ts`.

**G1.122 · A metadata read names the node's kind** (`metadata-of-kind`). `metadataOf(node, kind)` is for a caller that already knows the node is a `kind` (it checked, or found the node where only that kind lives), and dev fails when it isn't. A node that might be something else, plugin containers included, is read with `metadataIfKind`, which gives undefined there. That's what keeps a container whose metadata has an `ordered` field from renumbering like a list. `core/nodes.ts` · `plugin-metadata.test.ts`.

**G1.128 · A caret key on a selected widget leaves it** (`selected-widget-motion`). A selected widget keeps only a hidden caret no read answers, so a key that moves or extends the caret, passed on to the shared keydown or the browser, needs a real selection first: a caret at the edge the key moves toward, or for an extend the widget as a range anchored at its far edge. Dev fails a caret key the widget's handler passed on with the widget still selected. `checkMotionLeftWidget` · `selected-widget-motion.test.ts`.

**G1.131 · A reading-mode landing leaves no caret** (`reading-landing-leaves-no-caret`). Reading mode has no caret, so a landing there moves focus to its target and clears the selection: Firefox starts Tab from a selection, the others from focus. Dev fails a selection still in the landed block once the landing has scrolled (only that block, so a click elsewhere mid-scroll passes). `checkReadingLandingLeavesNoCaret` · `caret-landing.test.ts`, `reading-jump-focus.spec.ts`.

**G1.132 · The editor's delete runs, not the browser's** (`collapsed-delete-decided`). A collapsed Backspace or Delete in any editable block is written by the editor at `beforeinput` (`components/blocks/editable/collapsed-delete.ts`), so every engine takes the same bytes. Dev fails the `input` after one unless its `beforeinput` was declined for a named reason (a composition, a range, a soft keyboard's wider delete, a shown widget source). `checkDeleteDecided` · `collapsed-delete.test.ts`.

**G1.133 · Reading mode has one block stop** (`reading-tab-stops`). In reading mode Tab is the page's focus walk, so the editor keeps one block in it, the one whose own element last took focus (`components/editor-root/reading-focus.svelte.ts`), and every other block's focus element sits at -1. Dev fails a second element in the tab order that isn't a control (one left editable counts, the host's header doesn't). The same check ships as `tabOrder` for a plugin's tests. `checkReadingTabStops` · `reading-focus.test.ts`, `reading-keyboard.spec.ts`.

**G1.136 · A drawn block fills the element it was given** (`dom-view-content`). A `draw` fills a `div` under the block's host, which rects and the drag handle measure as the block, so it stays the host's first content child and never turns `display: contents`. A text block's `ctx.source` sits inside it holding no element but the editor's own painting. `blockContentElAt` hands caret routes that text element and `blockBoxElAt` hands rects the `div`, so chrome beside the text moves no offset and no rect. `checkDomViewContent` · `draw-host-text.svelte.test.ts`.

**G1.138 · A commit addresses live container states** (`block-list-state-mounted`). A container's state leaves the registry when it unmounts, and a commit reaching an unmounted one uses its node's ids (`scopeStateFor`). The check is for what the registry can't see: a state looked up before an `await` and committed after its container unmounted, whose getters read the dead component's props. `isUnmountedBlockListState` · `state-registry-lifetime.svelte.test.ts`, `range-edit-unmounted-container.spec.ts`.

**G1.141 · Asking for the caret's line moves nothing** (`line-read-restores-focus`). At a soft wrap the caret writer's `focusEndsLine` moves the focus to its line's end and back, which keeps the side of the wrap the browser shows it on. Dev fails when the move back doesn't return the focus, since the writer then puts it back by hand and loses that side. `checkLineReadRestored` · `line-read-restores.test.ts`, `caret-line-at-wrap.spec.ts`.

**G1.143 · A kind's write rule never deletes bytes outside the written span** (`write-rule-keeps-bytes`). A `rawWrite` may add bytes (a closer, a longer run), but every byte the write shares with the block around the span stays, in order, so a broken fence opener keeps its closer. One exception: a block the write emptied gives up its own marker, as a blank setext title loses its underline. Dev checks every run through `kindWriteRule`, and the title row's one-line rule through `writeRuleAt` (G4.245). `checkWriteRuleKeepsBytes` · `node-primitives.ts` · `write-rule-keeps-bytes.test.ts`.

**G1.145 · A fixed-up window reads back as itself** (`settled-window-reads-back`). A window a fix-up reports, with one block either side and every block no blank line parts from them (up to 16 KB), reparsed as one stretch gives the same blocks and the same hidden lines above each block of each blank run (a leaf's own trailing blank line counts as one), so no fence keeps an old pairing and no separator sits on the wrong block. A list item, which reads otherwise alone, is skipped. `checkSettledWindowReadsBack` · `fix-up/apply.ts` · `settled-window-reads-back.test.ts`, `blank-run-layout.test.ts`.

**G1.147 · Retired upward.** The draw host makes a text block's `ctx.source` before it calls `draw`, so the text element can't arrive after the reveal looks for it, and a drawing has no rendered half to hand over: the whole folded drawing is the click target.

**G1.149 · The editor fills its host.** Every mount route (the Svelte component, `createEditor`, the React and Vue wrappers) puts the editor root straight into an element the consumer owns, so the root's own rule is the one place a host's height can reach it: `height: 100%` beside `flex: 1`, and `height: auto` in host scroll mode. A sized host keeps the scroll and windowing inside it. `Editor.svelte` · `e2e/tests/host-fill.spec.ts` (Svelte, `createEditor`), `examples/adapter-suite/tests/host-fill.spec.ts` (every framework app).

**G1.150 · A rolled-back input repaints from the tree** (`repaint-reads-tree`). When an input the browser already drew writes nothing (a keystroke the tree rolled back after a container's rebuild threw), the block repaints from its bytes, and its element then reads back as those bytes, so the drawn character is gone. `checkRepaintReadsTree` · `editable-surface.ts` · `keystroke-rollback.spec.ts`.

**G1.151 · A keystroke owns what it wrote** (`written-unshared`). After a keystroke written in place, no node it wrote (the leaf and its ancestors) is still shared with an undo entry, since a write through a shared node rewrites history (G1.9). It runs on every key, over the nodes that key wrote; the whole-entry digest still runs at the next commit. `checkWrittenUnshared` · `leaf-commit.ts` · `keystroke-commit-frame.test.ts`.

**G1.154 · The caret's window holds the write** (`write-in-window`). When a content write's fix-up reports a replaced window, that window holds the written block, since the caret is placed by reading that window's blocks. A fix-up that moved no block reports no window at all. `checkWriteInWindow` · `content-write.ts :: settledCaretPosition` · `structural-descriptor.test.ts`, `replacement-focus-target.test.ts`, the simulation.

**G1.155 · A write's caret sits in its text** (`caret-in-written-text`). Every write of a block's text puts its caret between the text's start and its end, since the fix-up places that caret by counting through the written block and on into the next. An input read that drops bytes the browser left (a hidden `#` marker) moves the caret with them. `checkCaretInWrittenText` · `block-edit-core.ts :: contentUpdate` · `write-caret.test.ts`, `editable-surface-caret.test.ts`, `atx-closing-run.spec.ts` on Firefox.

**G1.156 · An undo puts back its entry, nothing more** (`history-install`). Once an undo or redo has installed its entry and placed the caret, the document's bytes are the entry's. A write in between (a block tidying itself up as the caret leaves it) would be a new edit inside the undo, and would clear the redo stack, so the write gate declines every write while the install runs. `checkInstalledEntry` · `history.ts :: restore` · `history-install.test.ts`, `grammar-restore.test.ts`, the behavior rows.

**G1.158 · A spliced opener takes in no block below** (`spliced-opener-closed`). A block a commit splices or moves in, or a byte splice writes, holds no opener it wrote (a `$$`, a `:::note`, a fence) that a block further down would close. Every write route closes one first; a content write and a removal aren't asked, and a range delete's survivor is held by the route rows. The byte splice's check runs the rule's own code, so it catches a skipped rule; the route rows catch a wrong closer. `checkSplicedOpenersClosed` · `checkSplicedChangesClosed` · `written-opener-routes.test.ts`.

**G1.159 · A written caret shows** (`caret-paints`). The caret writer writes a caret only where something shows it: text, a line the browser paints, or a widget's side (beside a picture, the drawn caret's bar). A spot with only hidden marker runs beside it, in a block holding focus (focus decides what hides), moves to visible text at the same offset, or is refused (no write, a false return); only a plugin block drawing nothing but markers gets there. `checkCaretPaints` · `browser/caret-writer.ts` · `caret-spot.test.ts`, `caret-shows`.

**G1.160 · Widgets lay out inline** (`widget-lays-out-inline`). A widget beside a caret the writer puts down computes an inline-level display (`inline-block` for a box). Laid out as a block it has no line beside it: a letter typed there lands on another line, Chromium starts no composition there, and nothing draws the caret. It fires whether or not the kind declares `frame`, since a plugin's widget sets its own `display`. `checkWidgetLaysOutInline` · `browser/caret-writer.ts` · `caret-spot.test.ts`.

**G1.161 · A typed letter lands at its caret** (`typed-insert-at-caret`). A collapsed typed insert the editor leaves to the browser (a caret in a text node, where the typing decision in `components/blocks/editable/typed-insert.ts` keeps the browser's insert) reads back at the caret it started at, or across hidden marker text from it, where placement picks the side. Anywhere else is an engine insert the decision has to take. `checkTypedInsertAtCaret` · `components/blocks/editable/editable-surface.ts` · `typed-insert.test.ts`, `typed-insert-at-caret.test.ts`.

**G1.163 · A decided caret key moves the caret once** (`caret-motion-decided`). A caret key the editor lands (`caret/caret-motion.ts`) records the selection the browser holds after its write; a different one at the next `selectionchange`, keydown, `beforeinput` or `compositionstart` means the browser's own move ran too. An editor write or a pointer press ends the record unchecked. `checkMotionDecided` · `browser/caret-writer.ts` · `caret-motion-decided.test.ts`.

**G1.165 · Retired upward.** A container's kind chords run from the block a key is pressed in, the last step of its keydown (`editor-actions/container-chords.ts`), so no container element carries a mark for `claimsChord` to find, and both read one walk.

**G1.166 · One copy of the editor** (`plugin-one-core-copy`). `definePlugin` marks each plugin with the copy of the core it ran in, so a plugin package that resolved a second copy (a version that doesn't match, or a bundler that didn't dedupe) warns at install, `grammar(plugins)` or an editor's own list, instead of running where the editor never reads. The mark is written in every build, so a copy running without checks is still caught; a hand-built plugin object carries none. `checkDefinedByThisCopy` · `schema/plugin-unit.ts` · `plugin-one-core-copy.test.ts`.

**G1.167 · Retired.** The whole-plugin run for `setup` plugins left `/testing` with the kits. `check` holds a plugin value: it refuses anything else, won't start with dev checks off, and fails on a dev warning (`check/check.test.ts`, `check/check-refusals.test.ts`).

**G1.168 · The editor writes a live edit over a selection** (`live-range-written`). The browser edits the selection as the DOM holds it, and an end of that can sit on either side of a hidden bracket, so in live mode every key and every composition over a selection in one block goes through `replaceDrawnRange`. Dev fails the shared range-edit wrapper declining a key over one; the composition commit takes the block's node and store, so it has no way to skip the write. `checkLiveRangeWritten` · `live-range-written.test.ts`, `live-ranged-edit.test.ts`.

**G1.169 · A finger's range leaves only a caret** (`finger-range-leaves-caret`). A phone draws its own handles and menu on any native range, so once the editor takes a finger's range over, the native selection is a caret. Until the next press, `selection/finger-takeover.ts` adopts every range the browser writes in that block (Safari writes its word back once, Android's held drag grows it); dev fails one it can't adopt, a native range beside the painted one. `checkFingerRangeLeavesCaret` · `touch-press.test.ts`.

**G1.170 · A range inside one block is the editor's only from a finger** (`owned-range-from-finger`). A mouse's or a keyboard's range inside one block is the browser's, and the overlay paints only what the editor owns, so a route that took one would paint over the browser's highlight and route its keys through the range handlers. `SelectionState.ownBlockRange` takes a `FingerPress`, which only `selection/pointer-gesture.ts :: fingerPress` makes, and dev fails one it didn't make. `checkOwnedRangeFromFinger` · `owned-block-range.test.ts`.

**G1.171 · A copy keeps the containers its ends sit in** (`copyMarkers`). A range entering or leaving a container copies the lines it covers with that container's markers, read off its own lines in the document. The container checkup copies into each kind's `deepNesting` leaf, and out of it for a line-prefixed kind, and reads the copy back under the same containers. `range-edit/copy.ts` · `testing/container-conformance.ts` · `clipboard-container-markers.test.ts`.

**G1.174 · A key typed over a range is the range's** (`typed-write-outside-range`). A character typed while the editor owns a range replaces the range (G4.108), and the range's handler takes it at its keydown, since beside a picture no engine sends a `beforeinput`. A block that writes a typed key itself under a range took one that was never its own, so dev fails a typed write through a block's text write (`editable-surface.ts`) while a range is owned. `checkTypedWriteOutsideRange` · `typed-write-outside-range.test.ts`.

**G1.175 · The menu over a selection has one to act on** (`menu-over-selection`). A right-click whose press landed on the selection opens Cut and Copy over it, so something that dropped the selection between the press and the menu (a press handler ending the range, say) would offer them over nothing. Dev fails a menu opened over the selection while `holdsSelection` says none is held (`editor-root/menus.ts`). `checkMenuOverSelection` · `menus.test.ts`.

**G1.178 · A cell's text range stays in its cell** (`cell-text-endpoint`). A finger's word in a table cell is stored at the cell's own path with text offsets, which only `SelectionState`'s cell snap keeps, and only while both ends sit in that cell. A text end there paired with one anywhere else is read as text where the delete, the copy and the paint expect a cell index, so dev fails one at every write of the pair. `checkCellTextEndpoint` · `owned-cell-range.test.ts`.

**G1.187 · The overlay paints what a copy takes.** A range across blocks paints one box over each block whose own bytes, up to its last line's text, lie inside the range's bytes (`rangeBytes`, what a copy takes) while its parent's don't, and over no other block. A table's rows paint through its cells, never as boxes. Checked both ways, each its own row, over the selection-partition draw, with an empty item and a fenced body at the range's end as named rows. `selection/range-bytes.ts :: rangePaint` · `selection-paint.property.test.ts`, `classify-block-selection.test.ts`.

**G1.188 · Retired upward.** Backspace, Delete and a cut remove a range through the range-edit core that writes the cut's clipboard, so the two can't part; G1.199 holds every removal route to the core's bytes.

**G1.189 · An undo reads under the editor's grammar** (`restore-grammar`). An undo entry keeps the grammar its tree was read under, and one restored under another has its bytes read again from the live document instead of installed, which leans on every block the undo leaves alone already reading under the editor's grammar. Either way, each block the undo put back that read alone as itself under the entry's grammar still does under the editor's (a block misread under both is G1.55's). `checkRestoredUnderGrammar` (`reads-back.ts`) · `history.ts :: install` · `grammar-restore.test.ts`.

**G1.190 · A draft hears every write** (`change-record`). While a draft is open, each write records the top-level blocks it changed, read over the blocks it names plus one either side (every block, for a keystroke that moves a fence), and a draft maps its ranges through the records. Checked after each write (nothing changed past what it named) and at a draft's commit (a range no record touched still holds the bytes it opened on). `checkChangeInReach`, `checkDraftBytesKept` (`change-record.ts`) · `commit-frame.ts`, `draft-registry.svelte.ts` · `change-record.test.ts`, `draft-registry.test.ts`.

**G1.191 · A marked shape reads what it writes** (a dev throw at registration). A `marked` line shape's `reads` has to take `first` and `rest` whole and stop there, and each one's trimmed blank-line form too, or a line the writer wrote reads back with marker left in its text. `normalizeRegistration` checks it for a stored kind and a `container` block type alike, before any line is read. `checkMarkedReads` (`schema/block-kind-descriptor.ts`) · `container-block.svelte.test.ts`.

**G1.192 · A block type's facts are page-wide** (`block-type-facts`). Every descriptor read is by kind, so a block type lends its derived facts to the page by its `plugin/name` while an editor runs it, and a second editor holding the same name doesn't replace them. When it derives other facts (they came from its options), dev warns and the first editor's stand: a fact can't depend on options, only a `draw` can. `holdBlockKind` (`schema/block-kind-descriptor.ts`) · `line-block.svelte.test.ts`.

**G1.199 · Every removal route leaves the core's bytes.** Backspace, Delete, Ctrl+Backspace, Ctrl+Delete and a cut by each of its routes over one range, and the keys and the block menu's Remove on a block focused whole, leave the bytes the range-edit core answers for it; a cut writes the core's copy, and one undo gives the source back. The ranges are the shapes a removal once parted on. `range-laws/removal-routes.test.ts`.

**G1.200 · Every removal route leaves the core's caret.** The same routes over the same shapes leave the caret where a byte splice puts the core's down: text at its exact byte, a block held whole or drawn as a picture through its own landing, a boundary as the gap caret held there (`selection/range-bytes.ts :: heldGapOf`), or as the text beside it where a paragraph takes the letter. A letter after the key leaves the blocks the letter typed over the range leaves. `range-laws/removal-routes.test.ts`, `range-laws/held-gap.test.ts`, `range-edit/whole-block-removal.test.ts`.

**G1.201 · A container's window reads back first** (`container-window-reads-back`). Before a byte splice reads a run of a list's, quote's or table's children again with the change made, it reads their old bytes the same way, and those must come out as the children the container held. When they don't, the child spans were stale or the container's own reading disagrees with the document's, so dev warns and the splice takes the top-level window. Inline in `tree-operations/container-window.ts :: containerWindow` · `container-window.property.test.ts`.

**G1.203 · Paint lands where it's addressed, or not at all** (a dev warning). A plugin's paint is stored in its block's own offsets, so a position outside the block's text (another block, a quote's marker), a mark, widget or replace on a block with children, and an inline widget outside prose or past the content are left out, one warning per plugin and problem. `inlineWidgetMiss`, `paintsOnlyClasses` (`decorations/paint-lands.ts`) · `plugin-paint.svelte.ts :: placed` · `plugin-paint.svelte.test.ts`, `paint-lands.test.ts`.

**G1.205 · A painted mark measures where its bytes are.** A paint's `from`..`to` is stored as offsets into its block's text, the last byte through `offsetAt(to - 1)` (in a quote the byte past a line's end is the next line's marker), and a handler's `MarkAt.range` maps back the same way. In a paragraph, a quote's second line and a cell the overlay covers the painted word and the handlers get its bytes; adding `block.from` reds the quote rows. `rangeIn`, `rangeOf` (`plugin-paint.svelte.ts`) · `paint.spec.ts`, `plugin-paint.svelte.test.ts`.

**G1.206 · Kept definitions are still the definitions** (`definitions-kept`). Each write says which blocks it took out and put in, or that it can't tell, and the editor reads the link definitions again only when one of those blocks holds one. When it skips, dev reads them anyway and warns if they changed: some route named less than it wrote. Skipped past 64 KB and under the perf instruments. `checkDefinitionsKept` (`definitions-kept.ts`) · `components/link-reference-map.ts :: definitionsAfter` · `link-reference-map.test.ts`, `definitions-refresh.test.ts`.

**G1.207 · A container's marker is read from its line shape.** The byte map finds where a line's text starts with the kind's own `reads` or `open`, so a `container` block type under a marker no built-in writes has a byte for every text position, and a range in it is cut and removed as the same range in a quote is. A kind that states no line shape is read by the built-in markers. `markerOf` (`tree-operations/container-offsets.ts`) · `plugins/blocks/container-bytes.svelte.test.ts`.

**G1.208 · A selected widget keeps a caret** (`widget-keeps-caret`). Text that arrives with no key (a soft keyboard, an emoji picker, an IME) goes only to a selection, so a widget selected whole in the focused block keeps a collapsed caret in that block, hidden, and the selection bridge puts it back when the browser moves or drops it. Nothing shows it, so G1.159 doesn't judge it (`placeUnshownCaret`). Dev fails the bridge's check with none there. Reading mode holds no caret and is exempt. `checkWidgetKeepsCaret` · `widget-keeps-caret.test.ts`, `typed-insert-class.spec.ts`.

**G1.209 · The kept bytes are the document's** (`kept-starts-current`). The record holds each top-level block's two strings. A byte writer changes the tree inside its `duringWrite` and hands back the runs it changed, or null, which forgets the record; a throw forgets it too. Dev fails a kept string unlike the tree's, a block count changed unannounced, and a read inside a write (answered from a fresh measure in every build). `invariants/kept-starts.ts` · `commit/kept-starts.ts` · `top-level-starts.test.ts`, `kept-starts-routes.test.ts`, `write-window-closes.test.ts`.

**G1.210 · A range edit reads markers through the line shapes.** A removal or a paste asks the host where a line's text starts and whether a line parts two blocks, and the host reads the grammar's `markedLines()` through each shape's own line syntax. So a `container` block type under its own marker keeps its lines as a quote does. Markers alone part two blocks only where they interrupt a paragraph. Over the built-ins every read ends where a run of spaces, tabs and `>` does. `range-edit/host.ts` · `range-edit/line-markers.test.ts`, `plugins/blocks/container-bytes.svelte.test.ts`.

**G1.211 · One write at a time.** A write started between another's first change and its announcement (from a write rule or a `rebuildRaw`, say) would vanish under the outer publish, so it writes nothing, pushes no entry, emits no `edit`, reports on `error` and throws in dev. Each entry point asks `startsAlone` first; `duringWrite` refuses a second window in every build. An `edit` or `selection` listener may write. `commit/reading-write-gate.ts` · `write-inside-write.test.ts`, `lint/content-version-doors.test.ts`.

**G1.212 · A range holds its whole blocks** (`range-holds-whole`). The bytes a copy, a removal and the overlay read span every block the coverage holds whole, a title row to its text. An end stepping back off a block it can't join would otherwise stop inside one: at a closed summary's text, before a `:::` closer. `rangeBytes` widens last; dev checks it. `checkRangeHoldsWhole` (`range-holds-whole.ts`) · `selection/range-bytes.ts :: rangeBytes` · `range-holds-whole.property.test.ts`, `selection/range-end-narrowing.test.ts`, `selection/cross-block/range-holds-whole.test.ts`.

**G1.213 · One paste, whatever brought it.** A paste by its event, a menu, Ctrl+Shift+V, `insertMarkdown` (its payload less one final line ending) or a cut pasted back leaves the bytes and the caret the range-edit core answers for the place, and one undo gives them back. A top-level text block's own write takes it where that write keeps the core's bytes (`paste-coordinator.ts :: leafWriteLands`), a byte splice otherwise. A range across blocks is removed first. `test/range-edit/paste-routes.test.ts` runs every route over each named place.

**G1.214 · A block written in place reads back with its run** (`settled-window-reads-back`). A keystroke that keeps its block's kind reports no window, yet its bytes can change a neighbour: a `"` that closes a title a definition above was waiting on. So where the written block stands flush against one, it is read with every block no blank line parts from it, and so is a list or quote it sits in. Skipped past 16 KB and in perf runs. `checkWrittenInPlaceReadsBack` · `fix-up/apply.ts`, `chain-rebuild.ts` · `settled-window-reads-back.test.ts`, `backing-out-opener-join.test.ts`.

**G1.218 · A core answer lands as answered** (`paste-lands-core-answer`). A paste, and a removal that names its block's own line, leave the core's answer as the splice writes it. A paste takes the block's write only at the top level, where the block reads back unchanged; a removal's own line always does, as only that write keeps it. Off under the perf instruments. `checkPasteLanded` · `selection/cross-block/range-paste.ts :: landAnswer`, `selection/cross-block/range-removal.ts :: commitRemoval` · `invariants/paste-landed.test.ts`.

**G1.219 · Kept bytes leave through a vouch** (`kept-starts-current`). A write that named too few blocks leaves the record wrong, and nothing at the write can tell. So a range gesture's read and a draft's commit compare the blocks they reach with the tree and read again, a byte splice and a paste's leaf write refuse the write, and `doc.text`, what a host saves, reads the tree. Each mismatch forgets the record and fires `error`. `KeptStarts.vouch`, `saved` · `kept-bytes-vouch.test.ts`, `save-reads-tree.svelte.test.ts`; the readers are G4.353.

**G1.220 · A fold keeps its lines** (`fold-keeps-lines`). A fold re-reads blocks where they stand: a container's new bytes placed as the blocks they read as, a join merged, a wait read again. It writes and takes blank lines and nothing else, so its list spells the same lines in the same order afterwards, blank ones aside. No read-back holds that, because lines written twice can read as the tree does. When it fires, a fold wrote at an index that had moved. Skipped past 1 MB. `checkFoldKeepsLines` · `chain-rebuild.ts :: foldWrite` · `fold-keeps-lines.test.ts`, `container-slot-reading.test.ts`.

**G1.223 · Retired.** A line break over a range runs at the place the range core picks, off any title row, so the check of where it landed went with the code that picked a block for it.

**G1.229 · A plugin mark's row is page-wide** (`inline-type-facts`). The readers of a construct's row take its kind, so a mark, or a marker pair's side, lends its row to the page by its `plugin/name` while an editor runs it, and takes it back when the last one stops. A second editor holding the name with another row (its marker or nesting came from options) is warned of, and the first row stands. `holdInlineConstructPolicy` (`schema/inline-construct-policy.ts`) · `test/plugins/inline/mark.svelte.test.ts`.

**G1.230 · The kept answers are the document's** (`kept-keys`). A block type's or an inline widget's `depends`, or a paint's `paintDepends`, is asked once per top-level block when its watch starts, then only for the blocks each write's runs replaced. Dev asks every block again after each settle (documents up to 2,000 blocks) and compares the answers: a difference means a write under-reported its runs, or a `depends` read more than its block (its place, another block). `checkKeptKeys` · `commit/block-keys.ts` · `depends.svelte.test.ts`, `paint-depends.svelte.test.ts`.

**G1.233 · `check` runs everything over every sample** (`check`). It installs a plugin value as an editor does, defaults and `options` at once, and runs each check over every sample of what it lists: block types (`sample` gates the rest), containers, inlines, commands and menus on a stand-in editor, rewrites, paint, a highlighter. An excuse that doesn't stand fails the run, as a dev warning does. A wait past `timeout` fails its row, unexcused; what a call leaves running is heard on its row for one macrotask, then on a later row. `testing/check.ts` and its cell files · `test/plugins/check/`.

**G1.237 · A relanding finds its byte** (`relanding-byte`). After an ancestor reads its bytes again (a `:::` fence grown by a colon, a quote a lazy line left), a keystroke's or a structural commit's caret goes back by its leaf's byte in that ancestor, an opaque body included, into whichever block holds that byte now. A null byte means the leaf is not in the ancestor, and the caret falls to its first byte. Inline in `editor-actions/ancestry-folds.ts :: leafByteIn` · `keystroke-relanding.test.ts`, `spill-landing.test.ts`, `opener-fence-growth.spec.ts`.

**G1.245 · A closed body holds no caret** (`closed-body-caret`). A caret landing (an edit's, a fold's, an undo's) resolves its leaf on the tree first, and one aimed into the body a closed container hides lands on its title row; a fold also moves a caret in the body there itself. Dev fails a collapsed caret a restore places there (a landing can't, as a hidden body isn't mounted). A range's end may stay in a body a fold closed over it. `checkNoCaretInClosedBody` · run by `selection/caret-landing.ts :: restore` · `closed-body-caret.test.ts`, `closable.svelte.test.ts`.

**G1.246 · A save lands before the undo reads its step** (`save-before-swap`). An undo, a redo or a mode change runs every mounted drawing's `save` inside `closeAll`, before the undo reads its step, so a box's unwritten text lands as the newest step and that undo takes it into redo, as 0.11.5's diagram box did. Dev names a draft a save left uncommitted; once the step installs, G1.156's gate refuses any write. A new document saves nothing. `checkSavesCommitted` · `draft-registry.svelte.ts :: saveAll` · `box-save.svelte.test.ts`, `drawn-blocks.spec.ts`.

**G1.252 · A press in a drawing reaches the editor** (`press-reaches-editor`). A drawing is mounted inside the editor, so a press its component stops never reaches the editor's drag-select or click handling; `Drawn.keep` claims a press and leaves it bubbling. Dev notes each press entering the drawing's element and names one that never came back up through it by the time the press ends. `checkPressReachedEditor` · `drawn-block/stopped-press.ts` · `press-reaches-editor.svelte.test.ts`, `mermaid-pan-gesture.spec.ts`.

**G1.262 · No write while a plugin answers** (`write-while-asked`). While the editor asks a plugin mid-gesture (a paste rewrite, a command's `when`, a caret menu's `accepts` or `rows`, a selection action's `capture` or `rows`), and while a paste that asked one lands, `commit` answers `busy` and `run`, `select`, `openMenu` and `openRows` answer false, each writing nothing; a write from inside one landed in the middle of the gesture that asked. Dev names the call. `schema/plugin-asking.ts` · `write-while-asked.svelte.test.ts`.

**G1.265 · The `spellcheck` option is a boolean** (`spellcheck-option`). `{ spellcheck }` shorthand in a plain-JS host hands the option the spellcheck plugin, which reads as on and leaves the plugin unlisted. Dev warns once per editor where the option is read. `components/Editor.svelte :: warnSpellcheckOption` · `spellcheck-option.svelte.test.ts`.

**G1.279 · A held range keeps its caret where focus is** (`range-caret-in-focus`). A phone keeps its keyboard up only while the page's caret sits in the editable that has focus. So while the editor holds a range, a block's text or the hidden input that has focus holds the caret too, never a rule or a rendered equation. Dev fails the selection bridge's check at each selection change. Focus on the root or the page body holds no caret and is not asked. Reading mode is exempt. `checkRangeCaretInFocus` · `range-caret-in-focus.test.ts`, `held-range-input.test.ts`, `editor-root/listeners.test.ts`.

**G1.280 · A caret put back keeps focus with it** (`restored-caret-focus`). A collapse, an undo, the host's `select` and the find bar closing put a caret back through `caret-landing.ts :: restore`; a caret written into a block that shows no text left every key dead. Dev fails the check after each caret it places, except in a block drawn in place of its text (rendered math), which isn't asked yet. `checkRestoredCaretFocus` · `restored-caret-focus.test.ts`, `caret-put-back.spec.ts`.

**G1.281 · A range end leaves its block only from its edge** (`end-crosses-from-edge`). Over a range across blocks, Shift+Left and Right and the word keys move the end one stop, as inside one block, so a block's edge is the only place the end crosses to its neighbour; a crossing from anywhere else skipped the text between. Dev names the end that crossed and where it landed, when the block's own character key still had a stop before its edge. `checkEndCrossesFromEdge` · `selection/keyboard-extend.ts :: extendRangeByArrow` · `end-crosses-from-edge.test.ts`, `same-key-as-one-block.spec.ts`.

**G1.284 · The find bar's kept matches are the document's** (`search-index-current`). While the bar is open its matches are kept per top-level block, and each write's runs say which blocks to read again. Dev compares every match with a fresh scan after each change (documents up to 2,000 blocks): a difference means a write under-reported its runs, or the kept blocks moved wrong past them. `checkSearchIndex` · `search/match-index.ts` · `match-index.test.ts`.

**G1.301 · The kept list of top-level nodes is the tree's** (`kept-tops-current`). An undo push copies this plain list, not the `$state` one, which pays a trap per block. The list follows each write's runs; a write that can't say or announces nothing, a throw, or a list swapped in unannounced drops it. Dev compares it with the tree after each write; G1.9's pushed-list check backs it. `checkKeptTops` · `commit/kept-starts.ts` · `top-level-starts.test.ts`, `snapshot-list-routes.test.ts`, `run-start-push-cost.test.ts`.

**G1.303 · A write strands no hard break** (`stranded-break`). A backslash break whose line an edit moves out of its block would end the block, and a reload reads it as a literal backslash. The list fix-up and the byte splice drop it with the edit; dev reads each write as one run of the document's bytes and names any break it left that way, so a route that skips both fails. It can't see a break left between two changes of one write. `checkNoStrandedBreak` · `editor-actions/commit/commit-frame.ts` · `stranded-breaks.test.ts`, `hard-break-seam.spec.ts`.

**G1.311 · A dropped break's open line lands open** (`open-lines-reopened`). An edit that takes the text of the line after a final hard break drops the break from the bytes, and the caret on that line lands as the pending break, so the next letter writes the break back. `legalizeWrite` names the lines a write dropped under its caret, the range core and the content write carry them on the caret, and the landing asks the block to open them; dev fails a landing whose block didn't. `checkOpenLinesReopened` · `selection/caret-landing.ts` · `break-line-removed.test.ts`, `pending-break.spec.ts`.

**G1.321 · One answer for a range inside one block.** Mod+X, the menu's Cut, Backspace, Delete and, in a text block, a range the editor holds leave the same bytes, caret and next letter over a range inside one text block or cell, in both modes and in a CRLF document, and one undo gives the source back. One known split is pinned: a key that leaves a line an on-type completer takes (`$$`) completes it, and a cut doesn't. `range-edit/in-block-removal-parity.test.ts`.

**G1.329 · A table lands as its twins.** A table interrupts a paragraph as a heading or a fence does, so a move, a removal or a range that leaves one under a paragraph line writes what it writes for those two: no blank line. A paragraph holding a delimiter row that made no table can't take a table under it, so there the blank line stays. `tree-operations/table-lands-as-heading.test.ts` runs each route with all three and compares.

**G1.337 · A container's table keeps only unchanged children** (`kept-children-current`). A list, quote or table finds the children a write changed from its bytes and child spans, reads again any an edit or a measure reached since its last build, and keeps the rest with their heights. A span left stale would keep a child whose bytes moved, with its old text's height. Dev compares each kept child's bytes with the tree's after each rebuild. `checkKeptChildren` · `windowing/list-windowing.svelte.ts` · `list-windowing-container-reads.svelte.test.ts`.

**G1.351 · No local `edit` while a peer's change waits** (`edit-while-peer-waits`). A host hands `applyChanges` each change in the bytes every `edit` it heard leaves, so a local write announced before a waiting change lands reaches it in bytes without that change. Dev names any `edit` but the peer's own announced while one waits. Two routes are known: an undo started from inside another's `edit`, which installs past the firm hold, and the expand of a collapsed body that `view.reveal` writes after an await. `checkNoEditWhileWaiting` · `commit/emit-edit.ts` · `remote-write-queue.svelte.test.ts`.

**G1.358 · A trail is its entry's step** (`trail-install`). Once a peer has written, each entry keeps its step as byte changes, recorded from every write the editor made into it. An undo or redo of such an entry leaves the text it found with that step undone. An entry no peer's write has moved yet installs its snapshot, so there the check also catches a write the recorder missed. `checkTrailInstalled` · `history.ts :: restore` · `undo-beside-a-peer.svelte.test.ts`.

**G1.377 · A torn-down block writes nothing** (`stale-block-write`). Typing can fold a block into its neighbour, and the removed block still blurs with its old index, so an empty heading's demote would land on whatever stands there now. A repair or a command from a block whose node isn't the tree's at its path writes nothing, and a shown source's Enter splits nothing; a typed write skips the read, since a key reaches only a live block. Dev fails a refused command, which only a live block sends. `standsInTree` · `surface-write.ts` · `stale-block-write.test.ts`, `torn-down-block-write.spec.ts`.

**G1.432 · A split keeps a heading's text** (`split-keeps-heading-text`). A cut with no text before it moves the whole heading down, `#` and all, in live mode past hidden openers too. An emptied `# ` left above draws nothing, and blurring it clears it in an undo step of its own. Dev fails a split whose first half is an empty heading with nothing after its marker. `checkSplitKeepsHeadingText` · `node-ops.ts :: splitHalves` · `split-keeps-heading-text.test.ts`, `marked-heading-head.test.ts`.

**G4.371 · A held block reads only its node's place** (`held-block-place`). A held block moves where it was last seen through the runs each write reports and answers only where its own node stands, so a block a write replaced reads -1, never a neighbour. Dev compares each moved read with a fresh walk once per version: a read the walk disagrees with, or a block lost from a slot no run named, means a write under-reported. `checkHeldBlockPlace` · `commit/document-read.ts` · `held-block.svelte.test.ts`, `held-block-routes.svelte.test.ts`.
