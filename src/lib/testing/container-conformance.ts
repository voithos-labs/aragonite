/**
 * The container cells: what `check` runs over a maker's container, on fixtures derived from its
 * sample, and what the built-in sweep runs over each built-in container with a hand-written
 * profile saying, per invariant, whether the cell asserts or is excused.
 */

import type { ContainerEditActions, FocusActions } from '../action-contracts';
import type { AnyBlockKind, CstNode, Document } from '../core/nodes';
import {
	displayLength,
	documentLineEnding,
	ownTrailingLineEnding,
	splitLines,
	trailingLineEnding,
	trimTrailingLineEnding
} from '../core/lines';
import { ancestorsOf } from '../core/paths';
import { createContainerEditActions } from '../editor-actions/container-edit';
import { createUndoController } from '../editor-actions/commit/undo-controller';
import {
	createStandardNestedActions,
	type NestedActionsBundle
} from '../editor-actions/nested/nested-actions';
import { createNestedFocus } from '../editor-actions/nested/nested-focus';
import type { EditEvent } from '../editor-events';
import { unfinishedReadings, waitingReading } from '../schema/block-openers';
import type { CheckContext } from './check-context';
import { isGridDescriptor, type BlockKindDescriptor } from '../schema/block-kind-descriptor';
import { writeContainerRaw } from '../schema/container-writer';
import { createSharingState } from '../tree-operations/sharing';
import { rebuildUnsharedAncestry } from '../tree-operations/chain-rebuild';
import { legalizeWrite } from '../tree-operations/content-write';
import { reservedChromeKindOf, rowMarker } from '../schema/reserved-chrome';
import { leafAtRawOffset } from '../tree-operations/container-offsets';
import { docPathFrom } from '../core/coordinate-spaces';
import { mountBlockListState } from './headless-block-list.svelte';
import { recordingFocus, stubBlockEdit, stubCaretMemory } from './headless-actions';
import {
	assert,
	assertIndices,
	assertIs,
	assertRebuildKeepsParsedBytes,
	copyThroughFunnel,
	fail,
	nodeAtPath,
	pathPassesThroughKind,
	subjectNode,
	subjectPath,
	type CellOutcome,
	type ConformanceCoverage,
	type KitCell
} from './conformance-core';
import { createDocumentStamps } from '../editor-actions/commit/document-stamp';

// ── Profile ──────────────────────────────────────────────────────────────────

/**
 * `containerChain` runs from the document root down to and including the kind under test. Its last
 * container has `targetChild` edited, so pick a child that is not the first, or a chain position
 * that is not zero, or the check proves nothing (`checkStripLocalIndexAddressing`).
 */
export interface LocalIndexFixture {
	source: string;
	containerChain: number[];
	targetChild: number;
}

/**
 * `source` parses to a document whose first top-level block is the kind under test. `bodyRaw`
 * replaces that node's last child and has to contain a line that reproduces the container's
 * terminator (a bare `:::` for a colon fence, a `</details>` line for an HTML close tag).
 */
export interface TerminatorCollisionFixture {
	source: string;
	bodyRaw: string;
	/** Required when the fixture node parses childless (its body lives in metadata): puts the
	 *  kit's `bodyWrite`-normalized bytes wherever that container keeps its body. */
	writeBody?: (node: CstNode, body: string) => void;
}

export interface ContainerConformanceProfile {
	/** A nesting where this kind is an intermediate ancestor of the doc-rooted `leafPath`. */
	deepNesting: { source: string; leafPath: number[] };
	/** Required when `localIndex` asserts on a strip or opaque kind. */
	localIndexFixture?: LocalIndexFixture;
	/** Required when `focusBubble` asserts: a source whose tree holds a node of the kind with ≥1 child. */
	focusSource?: string;
	/** Required when `terminatorCollision` asserts. `bodyRaw` goes through the kind's
	 *  `bodyWrite` rule, so it names the bytes a user types, not what reaches the tree. */
	terminatorCollisionFixture?: TerminatorCollisionFixture;
	/** Why no behavioral cell asserts: required when the profile excuses them all, and rejected
	 *  when any cell asserts. */
	wholeProfileExemption?: string;
	localIndex: ConformanceCoverage;
	ancestry: ConformanceCoverage;
	focusBubble: ConformanceCoverage;
	terminatorCollision: ConformanceCoverage;
}

// ── Report ───────────────────────────────────────────────────────────────────

export type ConformanceCell =
	| 'localIndex'
	| 'ancestry'
	| 'focusBubble'
	| 'terminatorCollision'
	| 'titleRow'
	| 'openerLine'
	| 'copyMarkers';

// ── Cell manifest ────────────────────────────────────────────────────────────

export interface ContainerCellContext {
	context: CheckContext;
	kind: AnyBlockKind;
	profile: ContainerConformanceProfile;
	/** The sample a cell types or reads, the first the kind declares unless set. */
	sample?: string;
}

/** The cells as data, so `check` and the built-in sweep run the same set; `titleRow`, `openerLine`
 *  and `copyMarkers` declare no coverage and always run. */
export const CONTAINER_CONFORMANCE_CELLS: readonly KitCell<
	ConformanceCell,
	ContainerCellContext
>[] = [
	{
		cell: 'localIndex',
		coverage: ({ profile }) => profile.localIndex,
		run: ({ context, kind, profile }) => checkStripLocalIndexAddressing(context, kind, profile)
	},
	{
		cell: 'ancestry',
		coverage: ({ profile }) => profile.ancestry,
		run: ({ context, kind, profile }) => checkInnermostFirstAncestry(context, kind, profile)
	},
	{
		cell: 'focusBubble',
		coverage: ({ profile }) => profile.focusBubble,
		run: ({ context, kind, profile }) => checkFocusBubbleTermination(context, kind, profile)
	},
	{
		cell: 'terminatorCollision',
		coverage: ({ profile }) => profile.terminatorCollision,
		run: ({ context, kind, profile }) => checkTerminatorCollision(context, kind, profile),
		falsify: ({ context, kind }) => refuseExcusedCollision(context, kind)
	},
	{
		cell: 'titleRow',
		run: ({ context, kind }) => checkTitleRowFeedsNoMetadata(context, kind)
	},
	{
		cell: 'openerLine',
		run: ({ context, kind, sample }) =>
			checkOpenerLineHoldsCaret(context, kind, sample ?? context.descriptor(kind).samples?.[0])
	},
	{
		cell: 'copyMarkers',
		run: ({ context, kind, profile }) => checkCopyKeepsMarkers(context, kind, profile)
	}
];

// ── (a) local-index addressing ───────────────────────────────────────────────

/** Asserts the addressed child is the one removed and the emitted path is the chain of local
 *  indices; the fixture avoids chain [0,0] child 0, where local and global indices coincide. */
async function checkStripLocalIndexAddressing(
	context: CheckContext,
	kind: AnyBlockKind,
	profile: ContainerConformanceProfile
): Promise<void> {
	const fixture = profile.localIndexFixture;
	if (!fixture) fail('localIndex asserts but the profile carries no localIndexFixture');
	const { containerChain, targetChild } = fixture;
	assert(containerChain.length > 1, 'chain has a top-level container + ≥1 nested level');
	assert(
		targetChild > 0 || containerChain.some((idx) => idx > 0),
		'localIndexFixture must edit a non-first child or descend through a non-zero chain position (else the local-vs-global check is vacuous)'
	);

	const outer = context.parse(fixture.source).children[0];
	const { deps, doc, events } = context.headless([outer]);
	const kindNode = subjectNode(doc, kind, containerChain, 'localIndexFixture');
	const controller = createUndoController(deps);
	const rootContainerEdit = createContainerEditActions(deps, controller);

	let parentBundle: NestedActionsBundle | null = null;
	let parentContainerEdit: ContainerEditActions = rootContainerEdit;
	let node = outer;
	for (let depth = 0; depth < containerChain.length; depth++) {
		const captured = node;
		const state = mountBlockListState(() => captured);
		const bundle = createStandardNestedActions(state, {
			scope: {
				index: containerChain[depth],
				get node() {
					return captured;
				},
				path: containerChain.slice(0, depth + 1)
			},
			caretMemory: stubCaretMemory(),
			reading: context.reading(),
			stamps: createDocumentStamps(),
			parent: {
				blockEdit: parentBundle?.blockEdit ?? stubBlockEdit(),
				focus: parentBundle?.focus ?? recordingFocus(),
				containerEdit: parentContainerEdit
			}
		});
		parentBundle = bundle;
		parentContainerEdit = bundle.containerEdit;
		if (depth < containerChain.length - 1) node = node.children![containerChain[depth + 1]];
	}

	assert(kindNode.children!.length > 1, 'kind node has ≥2 children to target a non-first one');
	const targetMarker = kindNode.children![targetChild].raw;

	const seen: EditEvent[] = [];
	events.on('edit', (e) => seen.push(e));

	await parentBundle!.blockEdit.deleteBlock(targetChild, 'keyless');

	// The commit replaced the ancestor nodes, so resolve again through the live document.
	const liveKind = subjectNode(doc, kind, containerChain, 'the document after the delete');
	const remaining = (liveKind.children ?? []).map((c) => c.raw);
	assert(!remaining.includes(targetMarker), `local index ${targetChild} was the child removed`);
	const editEvent = seen.find((e) => e.op === 'delete');
	assert(editEvent, 'a delete edit event fired');
	assertIndices(
		editEvent.path.slice(0, containerChain.length),
		containerChain,
		'path is the local-index chain'
	);
	assertIs(editEvent.path.at(-1), targetChild, 'path ends at the targeted local child index');

	// Compared against a fresh parse, not byte round-trip, which is trivially true here: this
	// catches an op that left the container's raw stale or its shape different.
	context.converged(doc, 'doc converges after a local-index op');
}

// ── (b) innermost-first ancestry rebuild ─────────────────────────────────────

function checkInnermostFirstAncestry(
	context: CheckContext,
	kind: AnyBlockKind,
	profile: ContainerConformanceProfile
): void {
	const { source, leafPath } = profile.deepNesting;
	const doc = context.parse(source);
	const root = doc.children[0];
	assert(pathPassesThroughKind(doc, leafPath, kind), `"${kind}" is on the leaf's ancestry`);

	const leaf = nodeAtPath(doc, leafPath);
	assert(!leaf.children, 'leaf is editable (no children)');
	const marker = `zzmark-${kind}`;
	leaf.raw = marker + '\n';

	// Fresh sharing state, no merge callback and the global grammar: the check covers only raw
	// propagation, and the kit owns no ids to reconcile a splice with.
	rebuildUnsharedAncestry(doc, leafPath, createSharingState(), null, context.grammar);

	assert(root.raw.includes(marker), `root raw reflects the deep leaf edit through "${kind}"`);
}

/** Shows the ancestry check can fail: an outer-to-inner rebuild leaves a strip or opaque root
 *  stale. False for a grid, which re-derives its whole subtree and so excuses ancestry. */
export function reversedAncestryLeavesRootStale(
	context: CheckContext,
	profile: ContainerConformanceProfile
): boolean {
	const { source, leafPath } = profile.deepNesting;
	const doc = context.parse(source);
	const root = doc.children[0];
	const leaf = nodeAtPath(doc, leafPath);
	const marker = 'reversed-mark';
	leaf.raw = marker + '\n';

	// Outermost-first: each ancestor rebuilt before its descendants are fresh.
	for (const ancestor of ancestorsOf(doc, leafPath)) writeContainerRaw(ancestor, context.grammar);

	return !root.raw.includes(marker);
}

// ── (d) focus-bubble termination at root ─────────────────────────────────────

/** Bubbles an out-of-range ArrowUp through the kind's own focus bundle, under a blockquote at its
 *  top edge, and asserts the root sees it once, catching wiring that re-enters or escapes twice. */
async function checkFocusBubbleTermination(
	context: CheckContext,
	kind: AnyBlockKind,
	profile: ContainerConformanceProfile
): Promise<void> {
	const source = profile.focusSource;
	if (!source) fail('focusBubble asserts but the profile carries no focusSource');

	const innerNode = subjectNode(context.parse(source), kind, 'first', 'focusSource');
	assert((innerNode.children?.length ?? 0) > 0, `"${kind}" node has children`);

	const rootFocus = recordingFocus();

	const focusRung = (node: CstNode, index: number, focus: FocusActions) =>
		createNestedFocus(
			mountBlockListState(() => node),
			{
				index,
				get node() {
					return node;
				},
				path: [index],
				caretMemory: stubCaretMemory(),
				reading: context.reading(),
				stamps: createDocumentStamps(),
				parent: { blockEdit: stubBlockEdit(), focus, containerEdit: {} as never }
			}
		);

	// At its own top edge, so moveFocus(-1) must delegate to root rather than re-enter.
	const outerNode = context.parse('> a\n>\n> b\n').children[0];
	const outerFocus = focusRung(outerNode, 3, rootFocus);
	const innerFocus = focusRung(innerNode, 0, outerFocus);

	// Inner delegates to outer.moveFocus(-1); outer is at its own top (index 3), so the
	// root sees index 2 exactly once.
	await innerFocus.moveFocus(-1, 'end');

	assertIs(rootFocus.moveFocusCalls.length, 1, 'bubble terminated at root exactly once');
	const bubbled = rootFocus.moveFocusCalls[0] ?? [];
	assertIs(bubbled.length, 2, 'root received exactly (index, position)');
	assertIs(bubbled[0], 2, 'root received the bubbled index');
	assertIs(bubbled[1], 'end', 'root received the bubbled position');
}

// ── (f) terminator collision ─────────────────────────────────────────────────

/** Writes a terminator-shaped body line through `bodyWrite`, as the commit path does, and requires
 *  the tree to match a fresh parse, since byte round-trip holds even through a collision. */
export function checkTerminatorCollision(
	context: CheckContext,
	kind: AnyBlockKind,
	profile: ContainerConformanceProfile
): void {
	const fixture = profile.terminatorCollisionFixture;
	if (!fixture)
		fail('terminatorCollision asserts but the profile carries no terminatorCollisionFixture');

	const doc = context.parse(fixture.source);
	const node = subjectNode(doc, kind, [0], 'terminatorCollisionFixture');

	const bodyWrite = context.descriptor(kind).bodyWrite;
	const ctx = { node, mode: 'literal', lineEnding: documentLineEnding(doc) } as const;
	const body = bodyWrite ? bodyWrite.normalize(fixture.bodyRaw, ctx) : fixture.bodyRaw;
	const children = node.children ?? [];
	const before = node.raw;
	if (children.length > 0) {
		children[children.length - 1].raw = body;
	} else {
		if (!fixture.writeBody) {
			fail(
				`"${kind}" parses childless, so there is no last child to overwrite — carry a ` +
					`writeBody seating the body where this container keeps it (metadata, typically)`
			);
		}
		fixture.writeBody(node, body);
	}
	// Through the chain rebuild a commit runs, which also re-reads the container's metadata.
	rebuildUnsharedAncestry(doc, [0], createSharingState(), null, context.grammar);

	// Without this the cell passes on a container the write never reached, which is how a body
	// written to the wrong place would look like it survived a collision it never saw.
	assert(node.raw !== before, `the fixture body reached "${kind}"'s own bytes`);
	context.converged(doc, `${kind} survives a body line reproducing its terminator`);
}

/** An opaque container wraps its body between its own marker lines, so a body line can reproduce
 *  its closer whatever it declares; a declared `bodyWrite` is tested on any contract. */
function refuseExcusedCollision(context: CheckContext, kind: AnyBlockKind): void {
	const descriptor = context.descriptor(kind);
	if (descriptor.containerContract !== 'opaque' && !descriptor.bodyWrite) return;
	fail(
		`${kind} ${descriptor.bodyWrite ? 'declares container.bodyWrite' : 'is an opaque container'}, ` +
			`and a body line reproducing its terminator truncates it, so assert terminatorCollision ` +
			`with a fixture whose body does`
	);
}

// ── (g) title row feeds no metadata ──────────────────────────────────────────

/** Written into the title row; distinctive enough that no fixture's title is it already. */
const TITLE_PROBE = 'probe title';

/** A title keystroke skips an opaque container's metadata re-read, so the row is written through
 *  that keystroke's rebuild and the tree has to match a fresh parse, every metadata key included. */
function checkTitleRowFeedsNoMetadata(context: CheckContext, kind: AnyBlockKind): CellOutcome {
	const descriptor = context.descriptor(kind);
	const chromeKind = reservedChromeKindOf(kind);
	if (descriptor.containerContract !== 'opaque' || chromeKind === undefined) {
		return {
			status: 'exempt',
			detail: `"${kind}" has no title row whose keystrokes skip the metadata re-read`
		};
	}
	const fixture = descriptor.samples?.[0];
	if (fixture === undefined) {
		fail(`${kind} declares a title row but carries no sample to write it in`);
	}
	const { deps, doc } = context.headless(fixture);
	const leafPath = [...subjectPath(doc, kind, 'first', `${kind} sample`), 0];
	const title = nodeAtPath(doc, leafPath);
	assertIs(title.kind, chromeKind, `${kind} sample opens a "${kind}" with its title row`);

	const owner = nodeAtPath(doc, leafPath.slice(0, -1));
	const lineEnding = documentLineEnding(doc);
	const body = { children: owner.children!, owner, lineEnding };
	const text = rowMarker(owner, title) + TITLE_PROBE + trailingLineEnding(title.raw, lineEnding);
	const write = legalizeWrite(body, 0, text, 'authored', deps.reading.grammar);
	const typed = createUndoController(deps).typeLeaf(docPathFrom(leafPath), write, 0);
	assert(typed.wrote, `${kind} takes a keystroke in its title row`);
	context.converged(doc, `${kind} after a keystroke in its title row`);
}

// ── (i) a copy keeps the container's markers ────────────────────────────────

const COPY_SENTINEL = 'copy sentinel';

/** A copy from a paragraph above into `deepNesting`'s leaf, and for a line-prefixed kind one out of
 *  it to a paragraph below, read back with that leaf's end under every container it sat under. */
function checkCopyKeepsMarkers(
	context: CheckContext,
	kind: AnyBlockKind,
	profile: ContainerConformanceProfile
): CellOutcome | void {
	const { source, leafPath } = profile.deepNesting;
	const kindPath = subjectPath(context.parse(source), kind, 'first', 'deepNesting');
	const descriptor = context.descriptor(kind);
	if (isGridDescriptor(descriptor) || leafPath.length <= kindPath.length) {
		return { status: 'exempt', detail: `"${kind}" holds no leaf of its own to copy into` };
	}
	const into = context.parse(COPY_SENTINEL + '\n\n' + source);
	const leafInto = [leafPath[0] + 1, ...leafPath.slice(1)];
	const length = displayLength(nodeAtPath(into, leafInto).raw);
	assert(length > 0, `${kind} deepNesting's leaf holds text to copy`);
	const chain = containerKinds(into, leafInto);
	const entered = copyThroughFunnel(
		context,
		into,
		{ path: [0], offset: 2 },
		{ path: leafInto, offset: length }
	);
	assertSameKinds(edgeKinds(context.parse(entered), 'last'), chain, `a copy into "${kind}"`);
	if (descriptor.containerContract !== 'strip') return;
	const out = context.parse(source + '\n\n' + COPY_SENTINEL + '\n');
	const below = { path: [out.children.length - 1], offset: 2 };
	const left = copyThroughFunnel(
		context,
		out,
		{ path: leafPath, offset: length > 1 ? 1 : 0 },
		below
	);
	assertSameKinds(edgeKinds(context.parse(left), 'first'), chain, `a copy out of "${kind}"`);
}

/** The kinds of the containers above the block at `path`, outermost first. */
function containerKinds(doc: Document, path: number[]): string[] {
	return ancestorsOf(doc, path).map((node) => node.kind);
}

/** The kinds of the containers above a document's first or last leaf, outermost first. */
function edgeKinds(doc: Document, edge: 'first' | 'last'): string[] {
	const kinds: string[] = [];
	let children = doc.children;
	while (children.length > 0) {
		const node = edge === 'first' ? children[0] : children[children.length - 1];
		if (!node.children?.length) break;
		kinds.push(node.kind);
		children = node.children;
	}
	return kinds;
}

function assertSameKinds(actual: string[], expected: string[], copy: string): void {
	assertIs(actual.join(' > '), expected.join(' > '), `${copy} keeps the containers its end sat in`);
}

// ── (h) the opener line holds the caret ─────────────────────────────────────

/** A waiting prefix of the fixture's first line is closed as it's typed, so the closed block must
 *  hold the caret at the prefix's end in a leaf, or the next letter lands in the body. */
function checkOpenerLineHoldsCaret(
	context: CheckContext,
	kind: AnyBlockKind,
	fixture: string | undefined
): CellOutcome {
	if (fixture === undefined) {
		return { status: 'exempt', detail: `"${kind}" carries no sample to type` };
	}
	const line = trimTrailingLineEnding(fixture.slice(0, fixture.indexOf('\n') + 1 || undefined));
	const readings = unfinishedReadings(context.grammar);
	let waited = 0;
	for (let end = 1; end <= line.length; end++) {
		const prefix = line.slice(0, end);
		if (!waitingReading(`${prefix}\n`, readings)) continue;
		waited++;
		const { deps, doc } = context.headless(`x\n\n${fixture}`);
		const write = legalizeWrite(doc, 0, `${prefix}\n`, 'authored', deps.reading.grammar);
		createUndoController(deps).typeLeaf(docPathFrom([0]), write, end);
		const leaf = leafAtRawOffset(doc.children[0], end);
		assert(
			leaf !== null && !nodeAtPath(doc, [0, ...leaf.path]).children?.length,
			`${kind}: typing "${prefix}" above it closes a block whose offset ${end} sits in no leaf`
		);
	}
	if (waited === 0) {
		return { status: 'exempt', detail: `no prefix of "${line}" waits on a closer below` };
	}
}

/** Text no fixture holds, which the untouched-lines check writes on the edited child's new line. */
const EDIT_MARK = '§edited';

/** An edit to one child rewrites that child's lines alone: every other line of the container keeps
 *  its bytes, however `source` spells them. */
export function assertUntouchedLinesKept(
	context: CheckContext,
	kind: AnyBlockKind,
	descriptor: BlockKindDescriptor,
	source: string
): void {
	// A grid writes each row from its cells, so a row's own bytes carry no edit to find.
	if (isGridDescriptor(descriptor)) return;
	const node = subjectNode(context.parse(source), kind, 'first', 'deepNesting');
	const children = node.children;
	if (!children?.length) return;
	const before = splitLines(node.raw).map((line) => line.raw);
	const index = children.length - 1;
	const previousRaw = children[index].raw;
	// The edit adds a marked line, so the lines after the mark are the ones below the child.
	children[index].raw = previousRaw + EDIT_MARK + ownTrailingLineEnding(previousRaw);
	writeContainerRaw(node, context.grammar, { index, previousRaw });
	const after = splitLines(node.raw).map((line) => line.raw);
	let mark = after.length - 1;
	while (mark >= 0 && !after[mark].includes(EDIT_MARK)) mark--;
	const below = after.length - 1 - mark;
	const above =
		before.length - below - splitLines(children[index].leadingTrivia + previousRaw).length;
	const at = (i: number) => (i < above ? i : i + after.length - before.length);
	const moved = before.findIndex(
		(line, i) => (i < above || i >= before.length - below) && line !== after[at(i)]
	);
	assert(mark >= 0, `${kind}'s writer dropped the line the edit added to its last child`);
	assert(
		moved < 0,
		`${kind}'s writer rewrote lines outside the child it was told changed: line ${moved + 1} ` +
			`"${before[moved]}" became "${after[at(moved)]}"`
	);
}

/** The writer's changed-child hint is a shortcut, never a different answer: the same children
 *  rebuilt with and without it give the same bytes. */
function assertHintedRebuildMatchesFull(
	context: CheckContext,
	kind: AnyBlockKind,
	descriptor: BlockKindDescriptor,
	node: CstNode
): void {
	const children = node.children;
	if (!children?.length) return;
	const index = children.length - 1;
	const previousRaw = children[index].raw;
	// Doubling keeps the child's own line shape, and with one operand the cross-node join check
	// still reads it as the kind re-emitting its own bytes.
	children[index].raw = previousRaw.repeat(2);

	writeContainerRaw(node, context.grammar, { index, previousRaw });
	const hinted = node.raw;
	writeContainerRaw(node, context.grammar);
	assertIs(
		hinted,
		node.raw,
		`${kind}'s writer writes the same bytes for a changed-child hint as for a full rebuild`
	);
}

/** The writer agrees with the parse of `source`: a rebuild keeps the parsed bytes, an edit to one
 *  child rewrites that child's lines alone, and the changed-child hint gives a full rebuild's bytes. */
export function assertWriterAgreesWithParse(
	context: CheckContext,
	kind: AnyBlockKind,
	descriptor: BlockKindDescriptor,
	source: string,
	label: string
): void {
	const node = () => subjectNode(context.parse(source), kind, 'first', label);
	assertRebuildKeepsParsedBytes(context, node(), kind);
	assertUntouchedLinesKept(context, kind, descriptor, source);
	assertHintedRebuildMatchesFull(context, kind, descriptor, node());
}
