# Group 2: property and regression tested

The words this catalog leans on, and what the enforcement levels mean, are in [the index](../invariants.md).

No runtime check sees these; the test suite is the whole enforcement. Test files live under
`test/invariants/`, and the arbitraries they draw random documents from live in
`test/invariants/arbitraries/`.

| ID     | What stays true                                                                 | Codes |
| ------ | ------------------------------------------------------------------------------- | ----- |
| G2.1   | Any string parses without throwing and serializes back to itself                | P·N   |
| G2.2   | The end-of-file edge states round-trip                                          | P·N   |
| G2.3   | The inline parser holds against its conformance corpus                          | P     |
| G2.4   | A rendered block's DOM text equals its ambient prefix plus its raw              | P     |
| G2.5   | The inline tree's offsets partition the block's raw                             | P·N   |
| G2.6   | Serialization ignores metadata and editor-level fields                          | P     |
| G2.7   | The range coverage partitions a selection cleanly, and the overlay reads it     | P     |
| G2.8   | Split and merge round-trip; ids, refs and children stay aligned                 | P·N   |
| G2.9   | A paste emits one `paste` op, over a range across blocks too                    | P     |
| G2.10  | Every keydown path hands its key to the caret memory's classifier               | P·A   |
| G2.11  | The inline scan covers every byte with known construct kinds, tiled             | P     |
| G2.12  | A caret placement ends every editor-owned selection, unless it's an extend      | L     |
| G2.13  | An edit leaves a tree whose serialization reparses to the same block shape      | P·N   |
| G2.14  | A format toggle applies exactly where the active-read says it isn't applied     | N     |
| G2.15  | A container rebuilt right after a parse writes back the bytes it read           | P·N   |
| G2.16  | A leaf written its own bytes changes nothing, and a keystroke moves one line    | P·N   |
| G2.17  | A commit that throws leaves the document and the undo stacks as they were       | N     |
| G2.18  | Copy, cut, paste, typing and deleting over a range keep the range-edit laws     | P·N   |
| G2.19  | A keystroke asks the edited block's paint and measures only its marks           | N     |
| G2.20  | A `use` that fails part way leaves the editor running the list it ran           | N     |
| G1.250 | Every block of a CRLF document reads at its LF twin's bytes                     | P·N   |
| G1.264 | A box marker on a paragraph's lazy line is text to the range core               | N     |
| G1.268 | An after-removal command's `when` is asked before the removal                   | N     |
| G1.290 | Outside bytes read back in place keep every block's id, at every depth          | N     |
| G1.291 | A range into a fence keeps its opening whether a line closes the fence          | N     |
| G1.292 | A lone quote marker pasted in a quote writes the typed marker's bytes           | N     |
| G1.345 | Two writes moved past each other converge, the remote bytes first at a tie      | P     |
| G1.346 | A write cut to its smallest changes gives its text and splits no pair           | P·N   |
| G1.347 | An `edit`'s changes are each cut to the bytes that differ, on every route       | N     |
| G1.350 | A peer's write is heard as the changes it was handed, cut to what differs       | N     |
| G4.442 | A break after its own key's keydown writes nothing, at a caret or a range       | N     |
| G4.512 | Cutting a write to its smallest changes keys each line and trims each pair once | N     |

### The entries

**G2.1 · Round-trip and totality.** `serialize(parse(s)) === s` over piles of arbitrary strings, and
the parser absorbs any input without throwing. `round-trip.property.test.ts`.

**G2.2 · EOF edge states.** An unclosed fence and unterminated HTML round-trip too. Same file, its
G2.2 block.

**G2.3 · Inline conformance corpus.** The inline parser holds against the conformance corpus.
`core/inline/scan/emphasis-flanking.test.ts` and `emphasis-pairing.test.ts`.

**G2.4 · The textContent equation.** `textContent === ambientPrefix + raw` over rendered prose, the
trailing line ending excluded (`docs/design/inline-parsing.md` § The textContent invariant), run in
jsdom. `textcontent-spine.property.test.ts`.

**G2.5 · Inline offset partition.** The inline tree's offsets partition the block's raw.
`inline-offsets.property.test.ts`.

**G2.6 · Serialization purity.** Serialization ignores metadata and editor-level fields.
`serialization-purity.property.test.ts`.

**G2.7 · Selection partition.** Every block strictly between a range's endpoints sits in exactly one
subtree `rangeCoverage` holds whole, inside an endpoint's block, or is an ancestor of the end's
block. `walkBetween` visits the blocks in order. How the overlay paints the range is G1.187's.
`selection-partition.property.test.ts`.

**G2.8 · Structural alignment.** Split and merge round-trip, and the id, ref and children arrays
stay aligned, in all scopes. `structural-id-ref-alignment.test.ts`.

**G2.9 · Paste op kinds.** Every paste emits one `paste` op whose `count` is the number of blocks
it landed as, 0 where it went in as text, whichever commit took it, over a range across blocks too.
A grid pasted into cells emits `tablePasteGrid`. `paste-op-kind.test.ts`,
`blocks/table/cell-paste-routing.test.ts`.

**G2.10 · Sticky-column keys.** The sticky column (the X position a vertical caret walk tries to
keep across shorter lines) is captured by a vertical arrow, kept through PageUp, PageDown and a
bare modifier, and dropped by any other key. Every keydown path hands its key to the caret
memory's `noteKey` rather than forgetting the memory outright: the behavior matrix plus the keydown
entry guard, run in jsdom. `sticky-column-matrix.test.ts`, `lint/caret-memory-keydown.test.ts`.

**G2.11 · Inline scan coverage.** The inline scan covers every byte, the constructs tile without
gaps, and every node's kind is in the vocabulary: the built-in kinds plus those an installed plugin
declared, so the property also runs with the bundled plugins' inline kinds registered.
`inline-total-coverage.property.test.ts`.

**G2.12 · Caret placement ends the editor's selection.** A placement that isn't an extend ends every
selection the editor owns (a cross-block range, a gap caret, a widget selected whole). The
programmatic route is `BlockComponent.focus`; `selection-claim-table.test.ts` runs every writer over
all three. The scan holds the rest: native placement (pointer entries declared per file), the park
verb's allowlisted callers, and the park verb on each leaf forwarding a shared caret entry point.
`lint/caret-gesture-range-reset.test.ts`; `range-interrupt-ops.spec.ts` uses real gestures.

**G2.13 · Shape fixed point.** An edit on a loaded document leaves a tree whose serialization
reparses to the same block shape and the same blank lines between blocks; G2.1 can't see a lost
block whose bytes were exact. Three lanes: the split, delete, merge, fill, empty, retype and update
gestures; inline-source paragraphs under the live split; and leaves blanked, filled and erased to
an empty last line inside fenced bodies. `shape-fixed-point.property.test.ts`,
`blank-runs.property.test.ts`, example cases in `parse-convergence.test.ts`.

**G2.14 · Toggle and active-read equivalence.** Over a RANGE, the toggle and `isInlineFormatActive`
agree: where the read says active the toggle unapplies, where it says inactive the toggle applies;
the cross-block toggle rests on it. The one branch outside it: where the delimiters paint, the bare
wrap writes unverified, on screen for the reader to fix (live-mode.md § 4.3). Every other branch
checks coverage, the split over every covering run of the kind. A collapsed caret is a different
set of rules entirely. `format-toggle-ladder.test.ts`.

**G2.15 · A container rebuild keeps its bytes.** Rebuild every container of a freshly parsed
document, innermost first, and the bytes come back, line endings included, so a first edit changes
only its lines. The generators spell tables, quotes and list items every way GFM reads alike
(padding, no edge pipes, escaped pipes, lazy lines, tabs, CRLF); a second property writes one cell
and checks only its row moved. `rebuild-keeps-bytes.property.test.ts`. The row writer reads cells as
the reader does (`cellText`); a dev check (`table-row-reads-back`) fails a fallback that misreads.

**G2.16 · An edit moves only its own lines.** Writing a leaf the bytes it already holds leaves the
document as it was, and one letter typed through the keystroke's route changes one line and leaves a
tree that reloads as itself. Both draw the blank-separated corpus and the respelled quotes and lists,
the keystroke the bundled alert and footnote too; a named row pins the retype of a tab-indented item
holding a table. The container kit holds a third-party `rebuildRaw` to the same rule.
`shape-fixed-point.property.test.ts`.

**G2.17 · A throwing commit changes nothing.** A commit mutation that throws publishes no partial
tree, leaves the undo and redo stacks as they were (`UndoManager.restoreStacks`), puts back each
scope's children, child ids, bytes, metadata and list counts, and every node `sharing.isShared`
cleared for a write where it stood, at any depth, emits `error{origin:'commit'}`, then re-throws
in dev and swallows in production. The table rebuild writes rows without asking (G1.9).
`commit-rollback.test.ts`, `commit-rollback-bytes.test.ts`, `failed-write-restores.test.ts`.

**G2.18 · The range-edit laws.** The gestures that copy, remove, replace or paste a range agree:
a copy and a cut write the same clipboard, a cut pasted back gives the bytes back, Backspace leaves
what a cut leaves, and so on, ten laws as properties through the editor's event routes, a drop in
the browser rows. A class that breaks one today is a row of `range-laws/known-failures.ts`
(its repro must still fail). `range-edit-laws.property.test.ts`, `range-law-cases.test.ts`.

**G2.19 · A keystroke paints one block.** Typing or a byte splice changes only the edited block's
node and its containers' bytes (rows for a paragraph, a list item and a quote). Each mounted block
reads its paint through `DecorationEngine.paintOf`, kept while its bytes hold and equal answers as
the same arrays, so a keystroke asks only the edited block's `paint` (a container goes to
`paintContainer`) and measures only its marks; a block is first asked once it mounts.
`e2e/tests/decorations/paint.spec.ts`, `paint-reactivity.svelte.test.ts`, `plugin-paint.svelte.test.ts`.

**G2.20 · A failed `use` changes nothing.** A `use` that fails part way (its list can't install,
the re-read throws, a plugin throws as it starts) leaves the editor running the list it ran: names,
definitions, block types, grammar, the undo stacks, each plugin attached once. Every `setup` and
cleanup finds the names and the document of one list, and `error` hears each throw once the list
is back, the failure last. A cleanup that throws fails nothing: it is reported and its plugin goes.
`failed-use-restores.test.ts`.

**G1.250 · A CRLF block reads at its LF twin's bytes.** Every block of a CRLF or mixed-ending
document reads its bounds, each character's `byteAt`, `offsetAt` back, its pieces and its title
where its LF twin does, carried past the endings before it (a `\r\n` takes two bytes where a `\n`
took one). A miss is the byte map clamping a line ending (`container-offsets.ts :: pairLines`).
`crlf-twin-positions.property.test.ts`, `block-at.svelte.test.ts`.

**G1.264 · A box marker on a lazy line is text.** A marker that can't interrupt a paragraph, on a line
under that paragraph's text, is the paragraph's lazy text, as the parser reads it, so a removal or
a paste beside it leaves what it leaves beside plain text. Under a list item, a marker at the item's
own column opens its box; one indented into the item's text is that text. The parser decides, and
the range host's marker read asks it (`range-edit/host.ts :: pastMarkers`).
`lazy-marker-text.svelte.test.ts`.

**G1.268 · A command's `when` is asked before the removal.** An `overRange: 'afterRemoval'`
command's `when` is asked of the block where text would land, as it stands, before the selection
goes: by the key's claim, `run`, `can` and a break that came as input (`refusedAtLanding`), and
inside one block by the dispatch (`runBlockLocalCommand`). An answer given stands after. A refused
command writes nothing; over a selection across blocks its key then does what it does with no plugin
binding (`commandAtLanding`, `landingBeneath`). `run-after-removal.svelte.test.ts`.

**G1.290 · A block read back in place keeps its id.** Bytes written from outside the tree (a splice,
Replace All) keep the id of every block a run reads back block for block, at every depth
(`block-id.ts :: keepUnchangedDeep`). A run that grows or shrinks keeps its first id only. A keystroke's
re-read keeps ids at its own level only, since its typed block can show text the re-read moved. The
scroll correction finds the block it holds by id, so a lost one moved the view. `reread-keeps-nodes.test.ts`.

**G1.291 · An open fence keeps its opening too.** A range from text into a fenced block's body keeps the
opening line whether or not a line closes the fence; with none, it does so while some of the body is
left (`range-edit/removal.ts :: enteredBlocks`). Otherwise a fence left open at the document's end lost
its opening and its code joined the paragraph. A paragraph whose first line only reads like an opener
(`:::note` with nothing closing it) is text. `open-fence-kept.test.ts`.

**G1.292 · A pasted quote marker is never taken in empty.** One line of quote markers alone (`>`,
`> >`) pasted in a quote goes in as text, the bytes typing it writes (`range-edit/paste.ts ::
perLineMarkersAlone`). Taken in by the quote around it, as a quote holding text is, it left no byte. A
list's bare item marker still joins the caret's item, and a clipboard with a line ending reads as
blocks. `paste-marker-alone.test.ts`, `clipboard/quote-marker-paste.spec.ts`.

**G1.345 · Two writes moved past each other converge.** Two writes on one text, each moved past the
other (`tree-operations/byte-changes.ts :: mapChanges`), give one text, the remote write's bytes
first where both insert at one byte. An inverse undoes its write, and a composed write is the two in
turn. `mapPos` keeps a position before the new text of a run replaced from it, else on its `assoc`
side of text written at or over it. In text with no lone `\r` or surrogate, nothing splits a pair no
input did. `byte-changes.property.test.ts`; the older routes' ties, `byte-change-ties.test.ts`.

**G1.346 · A write cut to its smallest changes keeps its bytes.** A write's changes, cut to the
bytes that differ (`tree-operations/byte-changes.ts :: smallestChanges`), give its text; each is its
own trim, and no edge splits a `\r\n` or a surrogate pair. A line the write renumbered changes only
in its digits, since the line key the schema registers masks them (`schema/line-keys.ts`).
`smallest-changes.property.test.ts`, `smallest-changes.test.ts`.

**G1.347 · An `edit`'s changes are cut to what changed.** Every write route's `changes` are each
its own trim, split no pair and are whole, however late the listener joined. A write that knows its
own changes (a draft, a block or item move, a moving drop, each Replace All hit) hands them over as
`exact` through `commit-frame.ts :: FrameWrite`, and the read side reports each with what else it wrote
(`byte-changes.ts :: writeChanges`). `edit-changes-smallest.svelte.test.ts`,
`edit-changes-joined.svelte.test.ts`, `plugins/edit-changes-ordered.spec.ts`.

**G1.350 · A peer's write is heard as it was handed over.** `applyChanges` lands each change it
is given, cut to the bytes that differ, and its one `edit` reports exactly those, with the caller's
`origin`. A change that narrows to nothing writes nothing and fires no `edit`.
`editor-actions/commit/remote-write.ts` · `remote-write.svelte.test.ts`.

**G4.442 · A key's default break writes nothing.** A break input after its own key's keydown is that
key's default, which the keymap already answered (ran it, or found it disabled), so it writes nothing at
a caret or over a range (`editable-surface.ts :: isEnterDefault`). Chromium and WebKit send it after the
key's handler returns. A prevented keydown sends no default, so a break after it, like a soft
keyboard's with no keydown, stands for its key. `keybinding-overrides.spec.ts`, every engine.

**G4.512 · The smallest changes cost a count.** `smallestChanges` keys each line at most once and
trims each line pair once, so it is linear: a key in a 1 MB list keys no line. A write's own
changes are asked for only while an open draft or an `edit` listener reads them, and one key is cut
once however many read it. `smallest-changes-cost.test.ts`, `key-changes-cut-once.svelte.test.ts`.
