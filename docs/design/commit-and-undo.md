# Commits and undo

What happens once an edit has decided what to write: the undo stack it lands in, the commit every structural edit runs through, and the events it sends out. [`structural-edits.md`](structural-edits.md) is what the edits themselves do, and `editor.md` § Serialization is how the document becomes text again.

## Undo / redo

One unified undo stack; browser contenteditable undo is off. Each entry is a snapshot (and, once a peer has written, a trail too: § Undo beside a peer):

```ts
// undo/types.ts
interface UndoEntry {
	snapshot: Document; // shares nodes with the live tree, see below
	blockIds: readonly string[]; // the top-level ID array, shared with the live one, never written in place
	selection: EditorSelection | GapCaretSelection; // anchor/focus in path addressing, or a gap position
	grammar: GrammarStamp; // the grammar the snapshot was read under
	integrity?: number; // DEV-only digest, verified on restore
}
```

Collapsed, single-block, and cross-block selections all use that one `selection` representation. The stack is capped at 200 entries (nobody has asked for more yet). On a restore the snapshot replaces the tree, so there's never a question of which state is correct, at least until a peer writes (§ Undo beside a peer).

**Unless the grammar moved.** Switch a plugin off and an older entry's tree still holds that plugin's blocks, so installing it as it stands would bring them back. So when the editor reads another grammar than the entry was read under (the block openers compared one by one, plus the setext switch), the undo reads the entry's bytes again instead. It splices the live document to them the way the byte splice does (§ The byte splice), so the blocks the undo didn't touch keep their nodes and ids, and the caret goes back to the byte it held, since its path may name another block now. That leans on the live document already reading under the editor's grammar, so whatever changes the grammar reads the document again first. G1.189 checks it in dev.

**Snapshots share structure with the live tree.** An entry references the live nodes rather than cloning them, and each node carries an editor-level epoch mark (`ownerEpoch`) recording whether a snapshot still shares it, so pushing an entry costs O(top-level children), not O(all nodes). The cost moves to mutation time as **copy-path-on-write**: before any write, the chain of nodes from the document root down to the target is copied and the copies spliced in, so a shared node is never written through. The commit steps own this protocol. A commit copies the path down to each scope it touches and hands the mutation an owned children array; the mutation copies each child it writes before writing it (`tree-operations/unshare.ts`, which the `CommitScope` adapter's view offers as `own`), and never writes through a node reference captured before the commit.

**The aliasing contract is bytes-scoped.** A node a snapshot still shares is read-only _on its serialized bytes_: it may move within the tree, since restructuring rewrites no bytes, but any write to its bytes must copy first. The derived inline cache is exempt by construction, living in an external WeakMap and never on the node. This is invariant G1.9 ([`invariants/runtime.md`](invariants/runtime.md)); in dev an integrity check digests each snapshot on push and re-verifies at every commit and restore, so a violating write is caught at the commit that made it, not at the undo that exposes it.

**Triggers.** An entry is pushed before every structural operation and before every cut or paste (a copy writes nothing, so it pushes nothing). Text input is batched: consecutive keystrokes in one block group into a single entry, broken by pauses, focus changes, structural ops, and any cut or paste. A typed run (`structural-edits.md` § Marker completion) stays one entry while its marker changes the block's kind, until a pause. A write the block's rules turn back into the bytes it already has (Backspace after the backslash of a table cell's `\|`, which the cell escapes again) commits nothing and pushes nothing.

**An entry is only a step if it changes the document.** Type a letter and Backspace it, or paste the selected text over itself, and the entry still gets pushed, but the stack passes over it: Ctrl+Z goes straight to the step below, and `can('history.undo')` (and redo) says no while nothing left on the stack would change a byte. Typing still clears the redo stack, even a run that changed nothing, same as every other editor. The check is cheap: an entry's top-level blocks are compared with the live ones by identity, bytes only where they differ, once per content version (`src/lib/undo/manager.ts`).

Every write to a block's text says which of those it is, as its `history`. Typing is `'join-typing'` (a Tab, and a key typed over a selection, count as typing). A command is `'entry'`: a format chord, a heading cycle, the code fence's language, a drawn block's shown source written back. An `'entry'` write ends the burst before and after itself, so one Ctrl+Z takes back the command and leaves the typing on both sides. It's a required argument of `updateBlockContent` and a required field of `writeText`'s write, so a new write can't forget to pick.

**Where undo puts the caret.** The snapshot's selection path is read live from the focused leaf, so undo lands the caret on the exact leaf that was being typed in, including deep inside nested containers. The offset on that leaf is the one the caller supplies rather than the live (post-edit) one, so the caret goes back to where the edit began:

- For typed text a block reads that position at `beforeinput`, which every input route fires (a composition reads it where the composition starts), so dictation or a soft keyboard undoes in place like a keystroke.
- Every other edit passes where it began, never where it leaves the caret: a command its selection's start, a paste the start of the range it replaced (or the side a selected widget was selected from), and the paste hands that one offset to every commit it makes. Over a range inside one block the two kinds of paste differ: text undoes to a caret at the range's start, as a letter typed over it does, and blocks undo to the range itself, selected again.
- When no ref reports a cursor (headless harness, handle drags, menu-driven ops), the path falls back to the commit's declared doc-absolute restore coordinate, so it resolves to the operated child rather than a scope-local index.
- While a widget is selected whole, the entry records the widget edge the selection came from (`docs/design/selection.md`).

**One gesture, one entry.** Plenty of gestures take more than one commit. An IME composition over a range or a selected widget is a delete the composed text then joins (`continueTypingBurst`, below), an inline-menu pick clears its query and then maybe inserts a block below, and replace-all is one commit per block it rewrites. Each runs its commits inside an undo step (`src/lib/action-contracts.ts` :: `CommitController`'s `undoStep(seed, run)`), and they undo in one press:

- The entry is pushed at the first write that actually lands. It holds the document from just before that write, and the selection as it stood when the step opened (a gesture often collapses its range before it writes anything; `seed` is the fallback when nothing's focused). Text written over the editor's own range inside one block (a finger's word) opens its step with `undoStepFrom` instead, so it undoes to a caret at the range's start, as text over the browser's range does.
- Every later write in the step joins that entry, and a step that writes nothing leaves nothing.
- The step ends when the gesture's own work finishes, or earlier at the author's next input in that editor (a key other than a bare modifier, a keyless `beforeinput`, a paste, a cut or a drop), so typing while a plugin's commit waits gets its own entry.

A gesture can't push an entry ahead of its write; all it gets is the step. The code keeps that rule rather than the types forcing it, though. A commit outside a step still pushes its own entry, and the typing batch pushes at a burst's first keystroke, before the keystroke writes. A keystroke that changes its block (a new kind, or several blocks) commits with `history: 'join-typing'`, so that commit lands in the entry the keystroke already pushed, ending the burst. The join holds only because nothing awaits between the batch push and the commit call.

The other way round works too: after a commit, `CommitController`'s `continueTypingBurst()` makes the next typing write join the entry that commit wrote. A composition over a range or a selected widget is the one user, so the composed text lands in the entry its removal opened (compositionend ends the continuation with `endContinuedBurst`).

## The commit primitive

Every structural mutation routes through one internal commit helper. Three entry points name the three scopes (a fourth, for an edit that already knows its bytes, is § The byte splice) (`src/lib/action-contracts.ts` :: `CommitController`): **`commitStructural`** (the document's children array), **`commitContainerStructural`** (one container's children array), and **`commitMultiScope`** (several container states in one logical step, a cross-container delete or an indent/unindent: one snapshot, one edit event, one atomic reactivity publish across every touched scope). The first two are just the third over a single scope, the document or one container, so every commit runs the same steps. A caller describes the change and the helper runs the commit steps around it, and each entry point resolves to whether any bytes landed (false when reading mode refused the write, the commit rolled back, or a `discardIfNoop` commit found nothing had changed). A commit can also pass `announce`, the line a screen reader hears about it ("Moved block to position 2 of 3"), spoken only after a commit that wrote. The split, from `editor-actions/block-edit-core.ts`:

```ts
await scope.commit({
	snapshot: { index: i, offset }, // where the caret goes back to on undo
	eventTarget: i, // the block the `edit` event names
	op: { kind: 'split', detail: { at: offset } },
	mutate: (view) => {
		/* cut view.children[i] at offset; return the structural change */
	},
	landing: () => scope.at(secondHalfIndex, [], CURSOR_EXACT_START),
	discardIfNoop: true // a split that moved nothing pushes no undo entry
});
```

The commit's steps, in order. `src/lib/editor-actions/commit/undo-controller.ts` :: `__commit` runs them all. The part from the first step to the `edit` event is the commit frame (`src/lib/editor-actions/commit/commit-frame.ts` :: `createCommitFrame`), which a keystroke runs too (below):

1. refuse a write started inside another (below), ask whether reading mode admits it, then let the write work out what it will write (the byte splice reads its new bytes here, § The byte splice), and stop at any no,
2. forget the caret memory and end the typing batch's current burst,
3. capture the snapshot (skipped when an open undo step or the typing batch already holds this gesture's entry, as above),
4. hand the mutation owned copies: the path down to each container scope, and a top-level children array of its own (the old one is what a throw puts back). With the document among the scopes that's a plain array off the `$state` proxy, published at step 8, since splicing the live one would pay a tracked write for every block it shifts,
5. run the mutation (and where it changed a list scope's items, renumber that ordered list's later runs, which sit outside the scope), then fix up every list it owned below a scope (step 6's fix-up) and rebuild the path down to it, deepest scope first and each container once. A mutation that reaches deeper than its scope's own list (a format toggle across items, a paste into a list item) asks its scope for it: `own` copies a path and leaves the list at its end to the commit, `writeLeaf` writes a leaf there with its fix-up, `splice` splices a list there with its fix-up (`src/lib/editor-actions/commit/scope-writes.ts`). That's why nothing outside the commit runs the fix-up, the chain rebuild or the open-tail step itself (G4.258),
6. run the one fix-up over each list the mutation wrote (`src/lib/tree-operations/fix-up/apply.ts` :: `fixUpEdit`, `structural-edits.md` § Structural operations). The mutation reports what its own kind did (a removed block, a move) through its scope's `describeEdit`, and the fix-up ends the line of every block it placed and of the block right above them, lays out the blank lines and merges the joins around the edit, then splices the result into the list,
7. give an emptied document its one empty paragraph (`src/lib/tree-operations/fix-up/apply.ts` :: `keepOneBlock`),
8. publish each scope's new children and ids, then rebuild every enclosing container's `raw`, deepest first and each container once, asking each container's own slot on the way out (`structural-edits.md` § The container `raw` contract),
9. if the file had no final line break before the commit, take the break off its new last line again, unless that line is blank (`src/lib/tree-operations/fix-up/apply.ts` :: `keepOpenTail`; `docs/design/syntax-tree.md` § Blank lines says why a blank one keeps it),
10. in a dev build, check every block the commit could have written,
11. tell any open draft what the write changed (§ Drafts), bump the content version, clear a gap caret, and, when the commit names an `op`, emit an `edit` event (`emitEdit`, which first reads the link definitions again if a block the write took out or put in holds one),
12. `await rendered()`, so the commit's render is in the DOM, then read the caller's `landing` and put the caret there, awaited,
13. speak the caller's `announce` line in the edit live region, when the commit wrote.

**One write at a time.** A write started while another is being written (from a write rule or a `rebuildRaw`, say) would vanish under the outer write's publish, so it's refused: nothing lands, `error` hears it, a dev build throws where it started, and production answers as it does for any refused write. An `edit` or `selection` listener runs once the write has announced, so it may write (G1.211).

A throw anywhere from the snapshot to the content version's bump (11) rolls the tree and the undo stacks back. A write route that changes a node in place asks `SharingState.isShared` first: the frame saves each node that answer clears, and that's how the rollback reaches it. A throw in the landing rolls nothing back: the commit already succeeded, so it's reported on the `error` channel (§ The event channel) and the next edit runs as normal.

**The keystroke takes the same frame, minus the wait.** A key that keeps its leaf's kind (most of them) writes in place: `src/lib/editor-actions/commit/leaf-commit.ts` :: `createLeafCommit` copies the path down to the leaf, writes it, runs the fix-up over the leaf's list (step 6) and rebuilds the ancestors, all inside the frame, then hands back where the caret goes only if the write moved it off the leaf. So a keystroke gets what a commit gets: the rollback, the dev checks (scoped to the leaf and its ancestors, which keeps typing cheap), the content version, and an `edit` that fires before the decorations re-read anything. Two things differ:

- It pushes no undo entry and ends no burst. The typing batch already pushed the burst's one at its first key.
- A rolled-back keystroke rolls back only what that key wrote, and takes the burst's entry back with it when that key opened it. The character the browser already put on screen goes too: the block repaints from the tree.

The landing is a value, not a callback that places anything: a position (a document path and an offset, where the path may name a container) or a stored selection. The commit reads it once its render is in the DOM, so it sees the tree the commit left, and hands it to the editor's one caret landing (`src/lib/selection/caret-landing.ts` :: `createCaretLanding`). That resolves the position to a leaf a caret can sit in, mounts each level on the way down, gives up if an undo, redo or document swap happened since the commit started, focuses the block through its own `focus` (a stored selection goes back at its exact bytes instead), and scrolls it into view when it's off screen. A few details, for the curious:

- A commit that reading mode refused lands nothing. One that `discardIfNoop` threw away still lands, since a refused merge still moves the caret across the boundary you pressed at.
- When an enclosing container collapsed during the commit, the collapse's position replaces the caller's, because the collapse rebuilt the blocks the caller's position names. When a container only gave up blocks (a lazy line leaving a quote), a caller's position in one of them follows its byte there.
- In a dev build, reading the landing must leave focus and the selection alone, so a landing that sneaks in a caret of its own gets caught the first time a test runs it.
- A commit can say how far its landing moves the viewport (`reveal`). It scrolls only when the caret isn't fully on screen, just far enough to show it, and holds nothing after.
- A gesture over a range that spans blocks gets one caret from the range replace, which holds each commit's landing instead of placing it (`CommitController`'s `holdLandings`) and then places the last one that wrote. An IME composition gets one too, before the IME writes anything, so the composition carries on in the block the removal kept.

Callers pick a scope; they never assemble the steps, and **this is the canonical entry for any new structural mutation** (the op-log isn't a commit step; it subscribes to `edit` downstream). The top-level and container action factories share one core through a `CommitScope` adapter, so the structural-edit sequence is single-sourced and the factories differ only in scope wiring and container-only concerns.

**Reading mode is refused where the bytes are written.** Every entry point that writes the document asks `src/lib/editor-actions/commit/reading-write-gate.ts` :: `admitsWrite` first: every commit and every keystroke written in place (both run the commit frame). Undo and redo ask its sibling `admitsHistoryRequest`. In reading mode each one declines, pushing no snapshot and emitting no event. Another editor's changes ask `admitsPeerWrite` instead and land there too (§ Remote writes).

- A keystroke asks once, before it picks between a commit and the in-place write, and comes back with `admitted: false` and no caret. A dev build also warns `[aragonite:reading-write]`, since whatever got there offered a write it shouldn't have.
- The reading-mode checks still left on gestures hide an affordance, or keep a promise the refusal can't keep by itself (a `run` that answers `false`, a key the editor still consumes).
- A mode switch commits whatever an open block is holding before the new mode takes effect, so that edit lands in the mode it was typed in.

The same check quietly refuses a write made for a document a `source` swap has replaced (a paste that waited on a slow clipboard read, say). Each write handle a block holds is stamped with the document it was made for (`src/lib/editor-actions/commit/document-stamp.ts`) as the block mounts.

**Nothing writes while an undo or redo puts its entry back.** From the document swap until the caret has landed, the gate declines every write, quietly, except one started inside the swap itself, which is refused out loud like any write inside another (G1.211). Otherwise a block that tidies itself up when the caret leaves it (an empty `#` heading turning back into a paragraph, say) would sneak a new edit into the middle of the undo and wipe the redo stack. The install awaits nothing but `rendered()`, so no key or click can arrive inside it and get dropped. A block's open draft (a shown math source, say) commits just before the swap, as a step of its own the undo then takes back, so redo brings it back too. A waiting `edit()` draft just hears the undo as one more write (§ Drafts). A shown source stays shown and fills with what the undo put back. In dev, G1.156 checks that the document ends up at the entry's exact bytes.

Two snapshots still come from outside the primitive. The typing batch's, pushed at a burst's first keystroke before its write, because a keystroke written in place pushes nothing of its own; and undo and redo's own, the current state they push onto the opposite stack before they swap (`captureCurrentState`).

**Persistent history.** The undo stack is session-scoped: in memory, cleared when the document closes. Cross-session history belongs at the save boundary, outside the editor, which only hands over the serialized document.

## The byte splice

Some edits know their answer as bytes before they touch the tree (a range edit works out the new Markdown first, then needs it applied). That's what `commitSource` on the same `CommitController` is for: you hand it a sorted list of byte changes to the current source (`{ from, to, insert }`, none overlapping) and where the caret goes in the result, and it does the rest.

```ts
await controller.commitSource({
	changes: [{ from: 6, to: 10, insert: 'four' }], // `changesBetween(before, after)` makes one from a whole new source
	caret: { at: 10, holds: 'text' }, // or 'block' (focused whole), 'boundary' (the gap caret), 'keep', or a landing read after it
	op: { kind: 'paste', detail: { count: 1 } },
	snapshot: { path, offset } // where undo puts the caret when nothing's focused
});
```

Each change re-reads the top-level blocks it reaches (`src/lib/tree-operations/byte-splice.ts` :: `spliceReading`). The read starts at the last block before the change that has text of its own (a blank line above can change how the block before it ends) and runs on past the change until the next block with text still starts where it stood. So a fence the change leaves unclosed (it deleted the closing line, say) swallows everything below it, the way a reload would, and a typo fix in a paragraph re-reads one paragraph. Openers that only open once a closer turns up (`:::note`, `$$`, `<details>`) get the same care both ways: one the change leaves waiting reads on to the first line below that could close it, and a closer the change writes reads back up to the opener it finishes. A block further up joins the read while its wait reaches the change. A link definition whose title has started is the one built-in case: the title stays open across every line a paragraph would run on to, so the read starts at the definition and runs on to where the title can end (`src/lib/schema/block-openers.ts` :: `waitingAboveThrough`). The reading says how far that is itself (`UnfinishedReading.crosses`, or to the blank line when it says nothing), so a plugin's block with the same habit is read the same way. Two windows that grow into each other read as one. All of this assumes the tree it starts from is a parse of its bytes: the splice rights what its window holds and leaves the rest as it found it.

Inside a list, a quote or a table at the top level, the read is smaller: just the children the change reaches, from the child before them to the first line of the next one with text, read the way the whole document is read and spliced into a copy of the container (`src/lib/tree-operations/container-window.ts` :: `containerWindow`). A paste in the middle of a 10 MB list reads a few hundred bytes instead of the list. It falls back to the top-level read whenever the change might reach past those children:

- a line it writes or takes could open or close something that waits on a closer (a fence, `$$`, `:::note`, `<details>`),
- a block above the container still waits where the container starts (a title that runs on into a list numbered from 2, or a table),
- it touches the container's first child (whose first line is the container's own) or bytes between children (a table's delimiter line),
- the container sits under a head line that holds no child (an alert's `> [!NOTE]`),
- the children don't read back as the same container, or the next child moved.

It only goes one level down for now, so a long list inside a quote, or an outline hanging off one item, still reads its top-level block whole.

**Where the caret goes.** A splice names its caret as a byte of its new bytes, or `'keep'`s the person's. `'keep'` (a peer's write, a host draft with no caret named) keeps the whole selection: a caret, a range (its start stays after text written there, its end before it), or the gap caret at its boundary. It moves only where a window reads the selection's block again or the editor's own range had to be cleared. A whole-cell table selection and an inline widget selected whole aren't kept yet.

Each splice places its caret once its render lands, so a second splice before then would leave the first one's byte stale. The editor keeps one waiting caret as bytes instead: a later splice maps it through its own changes and places it, and the earlier one places nothing. Two peer writes in one task, or a host draft made from a paste's `edit`, both land the caret where the person had it.

It goes through the same commit frame as everything else (reading-mode gate, undo entry, rollback, dev checks, the `edit` event, the landing), with two things missing on purpose: no list fix-up and no open-tail step. The read happens inside the frame too, so a plugin opener that throws on the new bytes fails the write and shows up on `error`, like any other write's throw. The bytes you hand it are final, with two exceptions every other write makes too. A hard break whose line a change moves out of its block loses its backslash, which a reload would read as text (`src/lib/tree-operations/stranded-breaks.ts`). An opener a change writes on a line of its own (a `$$`, a fence, a `:::note`) gets its closing line under it when a block below would close it otherwise, at whatever depth the change sits (`src/lib/tree-operations/spliced-openers.ts`). The splice makes both before it reads, and a caret you name past either moves with it. A change that joins two containers into one (two list items, say) doesn't get one yet. Blocks outside every window keep their nodes; inside one, the unchanged blocks around the change keep their ids at every depth, and so does each block read back in its own place (every block of a run read back block for block, or else the first), so their components and measured heights survive. G1.55 reads each window back together with the blocks around it, out to the blank lines, which is how a window cut short shows up in dev. Inside a container, G1.201 also reads the children's old bytes back first and warns when they don't come out as the children the container held.

A range edit reads its own answer this way too. Before it commits, the range-edit core asks what its new bytes hold (where the caret lands, what a paste over a range then lands on), and the editor's host answers with this read over the tree it holds instead of parsing the document (`src/lib/range-edit/host.ts` :: `rangeHost`). That read installs nothing; the bytes still reach the tree through `commitSource`.

`caret: 'keep'` is for a write the author didn't make just now (a plugin's fetch landing while they type): their caret stays where it is, moved past the new bytes, and it's only put down again when the splice read its block again. An unfocused editor gets no caret at all: a range left selected in it stays selected, moved the same way, and the focus stays wherever the person took it (`selection/caret-landing.ts` :: `LandOptions`, its `away`).

## Remote writes

`applyChanges` is how a host writes changes another editor made (`src/lib/editor-actions/commit/remote-write.ts`). It checks them against the bytes the editor holds, throws if one doesn't fit, cuts each to the bytes that differ, and hands them to the byte splice as `history: 'remote'`.

That one value changes four things:

- The bytes land exactly as given. The editor that wrote them already added any closer and dropped any stranded backslash, and adding them again would make the two documents differ.
- No undo entry is pushed, the typing burst stays open, and the redo stack stays.
- Reading mode takes it.
- The author's caret memory is kept unless the splice reads the caret's block again, and the caret is put back without scrolling to it.

The dev checks that hold the editor's own writes to its own form (an opener closed, no stranded break, the last line as it was, CRLF pairs kept whole) skip it. The checks that the tree reads back as its bytes still run. Its `edit` names `applyChanges` and carries the caller's `origin`, so a host can tell its own echo from a person's write.

A host can call it from inside the editor's own events, and then the change can't always land at once:

- While a write is open, from its first change until its `edit` starts (a `selection` listener inside it, say), the call throws. The host hasn't heard that write yet, so its change has no honest bytes.
- While a write's `edit` is being heard, while a local write's caret is landing, and while an undo or redo installs, the change waits. The waiting changes land in call order once the last hold ends, so the host hears the local `edit` first and its own change after. The bounds are checked at the call, against the bytes the changes before it will leave.
- A public write that starts meanwhile (a draft's commit, `run`, `openMenu`, an undo, a paste) lands what waits before it reads anything. Two routes still announce a local `edit` while a change waits, and G1.351 names both: an undo started from an undo's own `edit`, which installs past the firm hold, and a collapsed body that `view.reveal` opens from an `edit` listener, a write that starts after an await.
- `load` or a `source` swap drops what waits, since it was made for the old text.

A socket message can meet one hold on its own: an IME composing a word. The browser owns that word's text until the composition ends, and a write that redraws its block drops it. So a change that reaches the top-level block being composed waits, and every change after it waits too (a change elsewhere lands at once). The composition's own write lands what waits first and is written past it as a byte change (`writeOverWaiting`), so the host hears the peer's echo, then the word in bytes that already hold it; at a shared point the peer's text goes first. A composition that wrote nothing lets the waiting changes land once it has ended and rendered.

The holds and the queue live in `createWriteHolds`. Keys never meet a hold: every one lasts only microtasks, so a key's task always starts after it ends. The one key that meets the queue is the composition's own write above.

### Undo beside a peer

Ctrl+Z takes back your own writes and nothing of a peer's. A snapshot can't do that: it's the whole document from before your step, peer text missing, so installing it would delete theirs.

So the first peer write gives every entry on both stacks a **trail**: its step as byte changes, the ones that take the document back to the entry's snapshot (worked out from the snapshots, which share every block a step left alone). From then on:

- each peer write moves every trail past its own changes (`mapChanges`, newest entry first, carried down the stack), so a delete of your text splits around the peer's and your deleted text comes back after theirs,
- each of your writes puts its own undo on the front of the top entry's trail, so a typing burst a peer wrote into is still one step,
- an undo or redo of an entry a peer's write moved composes its trail and reads the result in, the way a grammar change reads an entry's bytes again, and pushes the exact inverse onto the other stack. It's heard as one `edit` with those changes.

An entry no peer write has moved since its push still installs its snapshot, which is the same text. An editor nobody writes to never builds a trail. `load` and a `source` swap empty both stacks, and the next step is plain again. The code is `src/lib/editor-actions/commit/trails.ts`, and G1.358 checks each install of an entry with a trail in dev.

## Drafts

A draft is an edit held outside the document until it commits: a plugin's or a host's write, a shown math source, a diagram's edit box. It's a `Draft` (`src/lib/schema/drafts.ts`) from `edit()` on the editor, and its positions are byte offsets into the text as it stood when the draft opened. Its commit is one byte splice, so one undo step, landing after whatever the author typed in the meantime, or it's refused with a reason (`moved`, `unloaded`, `off`, `reading`, `overlap`, `illegal`, `busy`, `empty`, `closed`) instead of throwing. A plugin's draft is refused as `off` once `use` turns that plugin off in the editor. One committed inside another write is `busy`, and a dev build throws it too. The splice can add to what a draft writes (a closing line its opener needs folds into the change, and G1.190 records it) and takes out only the backslash of a hard break the draft strands outside its ranges. A block's own draft (`openDraft` on its context) also watches the block's bytes, and the editor closes it at a swap, a mode change or an undo, through the `close` it was opened with.

The interesting part is how a draft knows the document moved under it. While any draft is open, every write records what it changed (`src/lib/editor-actions/commit/change-record.ts`):

- The commit frame reads the top-level blocks the write names, plus one either side since the fix-up rewrites the block above, before and after the write, and keeps the run that differs. A keystroke names its own block (or all of them, when it opens, closes or moves a fence, which re-pairs blocks however far below), a container's commit its top-level block, the byte splice its windows. A commit on the document's own list can reach any block, so it reads them all (it already copies that whole list anyway).
- An undo or redo records its swap the same way, and so does `use` when it reads the document again under the new plugin list. The bytes stay, so a waiting draft just follows them into the new blocks; the block drafts close, since their blocks are rebuilt.
- A draft maps its ranges through every record since it opened, one change of each write at a time, so a format chord's markers on either side of a range leave it whole. Text written before a range moves it, text written at its start or end lands outside it, and text written inside it makes the draft `stale` and its commit refuses as `moved`.
- Text equal to its neighbours could have gone in at several places (type `e` into `@que`, before or after the `e`, and the bytes come out the same). A keystroke in a top-level block says which with its caret; a write that hands over its own changes (a draft, a move, a drop, Replace All) says exactly; inside a container (where the caret's byte can cost a walk over the container's lines) and for any other write, every place it could have gone counts as changed. A draft refused once too often costs a retry, and one landed beside the text would be a wrong write.

With no draft open a write does nothing extra, and a keystroke pays one check. `stale` is reactive, so an edit box drawn from it hears a write while it's still open, not when it saves. G1.190 checks in dev that no write changed a block past the ones it named, and that a draft no record touched still reads the bytes it opened on.

## The event channel

Anything outside the editor that wants to hear what happened subscribes through `on(name, cb)`, which returns a function that unsubscribes. Each event fires synchronously from wherever the thing happened, on the channel the editor's internals hear too. What each carries is in the consumer's reference, `docs/guide/consumer-guide.md` § Events. This section is where the channel's events come from (most of them, anyway; `presentationModeChange` and `themeChange` just echo a prop change).

- **`edit`** fires at every write, as it lands. A commit that names an `op` emits that structural variant (`schema/operations.ts` lists them). A keystroke written in place emits `input` (`src/lib/editor-actions/commit/leaf-commit.ts`). The history layer emits `undo` / `redo` as it puts the entry back, before the caret's placed. And find/replace emits one `replaceBlock` for a whole replace-all, since its per-block commits name no `op`. Consecutive keystrokes share an undo entry, but that's all the batching does: each one still fires its own `edit` right away.
- **`selectionChange`** (a host's and a plugin's `selection`) is sent from one place (`selection/selection-announcer.ts`), which drops a repeat of whatever it sent last. It hears the editor's own caret placements as they happen, writes to the selection state, a few explicit announcements (focus leaving, a document swap), and a bridge for the carets the browser places itself. The payload is read when the event goes out, so a gesture that writes the selection state and then moves the caret mustn't announce in between. The state store takes a batch for that, and the restore route wraps both halves in one (`docs/design/selection.md` § Cross-block selection). Every write holds one too, until its bytes are announced, so a subscriber never reads a half-written tree and hears one event for whatever the write did to the selection. Selecting an image whole announces once, with the image's edge as the caret. Ending that selection announces nothing of its own, since whatever ended it announces itself.
- **`sourceSwap`** fires when a `source` prop write replaces the whole document, once the new tree, the cleared selection and the link references are in place. It's how a listener tells a swap from an edit; a host and a plugin hear it as `load`. Before any of that, the swap throws away every draft. A draft is an edit that waits outside the document until it commits (a code fence's language field, a diagram's edit box, a math block's shown source), holding the bytes it opened on, and they're all kept in `src/lib/editor-actions/commit/draft-registry.svelte.ts`. The torn-down block still blurs a render later, so a draft goes stale with the swap and its commit writes nothing to a document that's gone. A mode change closes the drafts too, after the switch's own blur has saved the focused one.
- **`menuChange`** (a host's and a plugin's `menu`) reads one open-menu registry (`components/menu/menu-presence.svelte.ts`). Every menu and popover adds itself there along with its own close function, so it counts as open exactly while it's mounted. The registry closes each one on a click outside it or on Escape (newest first), wherever focus is, because Safari never focuses a clicked button and a menu waiting for its opener to blur would just stay open. A document swap and a mode change close them all with one call. The toolbar's heading flyout closes through the registry too, but with `trackUncounted`, so it never counts as open.
- **`searchChange`** (a host's and a plugin's `search`) comes from one `$effect` in `Editor.svelte` that compares `search-state.svelte.ts :: viewKey` with the last one it fired on, so whatever changes the search, it fires once per flush. A regex scan or a replace that's still running doesn't count as a change until it lands.
- **`error`** is where every failure the editor caught instead of throwing ends up. A subscriber that throws never starves the others, a block that throws falls back to a readable version while its siblings carry on, a plugin's paint that throws keeps what its block painted last instead of going blank, and a plugin command that throws does nothing. Origin `commit` also covers a replace-all that failed to build a subtree. The commit primitive section above says which throws inside a commit roll the tree back.

The debug op-log is a subscriber to `edit`, not a call from commit sites, and a future persistent-history layer hooks in the same way. A paste emits `paste` on every route, with `count` the number of blocks it landed as (0 where it went in as text); a grid pasted into a table emits `tablePasteGrid`.
