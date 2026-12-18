/**
 * Dev-mode performance counters for the profiling harness. It depends only on the build flags,
 * so anything that records into it can import it. Recording stays off until a runtime switch that
 * turns on only in a dev build or a test run, leaving production one boolean check per record
 * call. Internal: never exported from the editor barrel.
 */
import { devChecksOn, isTestProcess } from '@voithos-labs/aragonite/dev-checks';
import type { DocumentView } from '../core/node-views';

export interface PerfSnapshot {
	snapshotCount: number;
	snapshotCloneBytes: number;
	rebuildDepths: Record<number, number>;
	/** Parses of a rebuilt container's own bytes, to re-derive its kind or metadata
	 *  (`schema/container-raw.ts :: parseContainerRaw`), and the bytes they read. */
	containerKindReparses: number;
	containerReparseBytes: number;
	/** Reads of a rebuilt container's first line alone, to re-derive its kind or metadata. */
	openerLineReads: number;
	/** Lines a quote or list item rebuild read through its line syntax, each reading counted. */
	stripLinesRead: number;
	/** Children a list's full rebuild joined, one pass over its items. */
	joinedChildReads: number;
	/** Children the byte splice's closer lookup compared to find which ones its change reached. */
	siblingsCompared: number;
	/** Lines a byte map paired between a container's bytes and its children's, to find a leaf or a byte. */
	linesPaired: number;
	/** Container lines a range edit's layout placed in the document's bytes, each counted once. */
	linesLaid: number;
	/** Windows the byte splice read from a document's bytes; a reading a caller took from the one
	 *  its document kept is `spliceReadsKept`. */
	spliceReads: number;
	spliceReadsKept: number;
	/** Top-level blocks read to find where one starts in the document's bytes: flat per edit,
	 *  however long the document. */
	topBlocksMeasured: number;
	/** Top-level blocks copied off a document's list whole, the editor's `$state` one included. */
	topListCopied: number;
	/** Times the document's text was read off the tree, every top-level block's strings once. */
	textReads: number;
	/** List items whose marker the marker-width counts read, the column's own cost. */
	listMarkerReads: number;
	parseCount: number;
	parseMsTotal: number;
	parseBlockCount: number;
	/** Bytes every block parse read; what a keystroke's join ask costs. */
	parseBytes: number;
	inlineComputeCount: number;
	/** Inline parses that built scan state: the ones plain text could not skip. */
	inlineScanCount: number;
	/** Inline tables read with no plugin list, which no editor's own parse should ask. */
	everyPluginTableReads: number;
	/** Inline tables built: once per change to what an editor reads, never per keystroke. */
	inlineTableBuilds: number;
	/** Inline-format coverage reads that actually parsed: what a toolbar's pressed state costs. */
	formatCoverageReads: number;
	/** Renders of inline content read back for what the screen shows: what a hidden edge costs. */
	screenReads: number;
	/** Reads of a block's hidden marker runs for its edge rules: one per key press, not per question. */
	markerRunReads: number;
	/** Walks of a block's links for a reference whose text an edit changes: none in a plain block. */
	referenceWalks: number;
	/** Walks up a block's containers for a chord one of them may bind: none for a typed letter. */
	containerChordWalks: number;
	/** Asks whether a block type places a command a key resolved: none for a typed letter. */
	placedLookups: number;
	/** Containers whose lines the document byte map paired to place one byte. A caret move pairs
	 *  none. */
	byteMapReads: number;
	/** Walks of a whole document's blocks; a plugin's read of a block makes none. */
	documentWalks: number;
	/** Writes whose runs the document read logged to move a held block: none until a plugin holds one. */
	hintRunsLogged: number;
	/** Block views made for a plugin: one per node read, never one per block of a list nobody reads. */
	blocksBuilt: number;
	/** Block views handed to a plugin, one already built included: what a walk of the document costs. */
	blocksRead: number;
	/** Top-level strings a write kept so a `Doc` it replaced can still read its text. */
	stringsKept: number;
	/** Blocks a surface's `depends` was asked about: one per key typed, none with no surface. */
	keysAsked: number;
	/** Writes a watch of `depends` answers heard: none from one nobody reads any more. */
	keyWritesHeard: number;
	undoLiveBytes: number;
	undoEntryCount: number;
	blockRenderCount: number;
	blockRenderMsTotal: number;
	keystrokeInPageMs: number[];
	/** From the first repaint request of a task to the drawn caret's paint, one entry per paint. */
	caretPaintMs: number[];
	/** Paints at an animation frame that moved the drawn caret: a move no caret write asked for. */
	caretFrameMoves: number;
	/** Every paint of the drawn caret, at a frame or not; a page scroll should cost none. */
	caretPaints: number;
	/** Answers the caret's look computed rather than found in its cache: one per change, not per paint. */
	caretLookComputes: number;
	/** Inline nodes the look examined to find the constructs around the caret. */
	caretLookNodeVisits: number;
	/** Reads of the caret's raw offset from the DOM the look made. */
	caretLookOffsetWalks: number;
	/** Ancestors the check for a caret the browser left off its spot climbed, and the walks it made. */
	caretCanonicalSteps: number;
	caretCanonicalWalks: number;
	/** Dry runs of the next insertion the look made, and the parses of their results. */
	caretLookPreviews: number;
	caretLookParses: number;
	blockRenderPaths: string[];
	mountedBlockCount: number;
	/** One path per call of a paint source for a block: a keystroke should add the edited block's. */
	paintCallPaths: string[];
	/** One path per mark overlay measure that held a mark: what a keystroke re-measures. */
	markMeasurePaths: string[];
	islandRebuilds: number;
	islandKeyScans: number;
	/** Code units a collapsed delete segmented around the caret, summed over deletes. */
	deleteWindowUnits: number;
	/** One entry per windowing height table built: the list's path and the width it estimated at. */
	heightTableBuilds: { path: string; width: number }[];
	/** Checks of whether a change moved the focused block past a neighbour, which only a rebuilt
	 *  height table pays for. */
	neighbourPasses: number;
	/** Blank-line and neighbour fix-up passes run over a body after an edit. */
	settlePasses: number;
}

let enabled = false;
let counters = emptySnapshot();
let keystrokeStart: number | null = null;
let caretRequestedAt: number | null = null;

function emptySnapshot(): PerfSnapshot {
	return {
		snapshotCount: 0,
		snapshotCloneBytes: 0,
		rebuildDepths: {},
		containerKindReparses: 0,
		containerReparseBytes: 0,
		openerLineReads: 0,
		stripLinesRead: 0,
		joinedChildReads: 0,
		siblingsCompared: 0,
		linesPaired: 0,
		linesLaid: 0,
		spliceReads: 0,
		spliceReadsKept: 0,
		topBlocksMeasured: 0,
		topListCopied: 0,
		textReads: 0,
		listMarkerReads: 0,
		parseCount: 0,
		parseMsTotal: 0,
		parseBlockCount: 0,
		parseBytes: 0,
		inlineComputeCount: 0,
		inlineScanCount: 0,
		everyPluginTableReads: 0,
		inlineTableBuilds: 0,
		formatCoverageReads: 0,
		screenReads: 0,
		markerRunReads: 0,
		referenceWalks: 0,
		containerChordWalks: 0,
		placedLookups: 0,
		byteMapReads: 0,
		documentWalks: 0,
		hintRunsLogged: 0,
		blocksBuilt: 0,
		blocksRead: 0,
		stringsKept: 0,
		keysAsked: 0,
		keyWritesHeard: 0,
		undoLiveBytes: 0,
		undoEntryCount: 0,
		blockRenderCount: 0,
		blockRenderMsTotal: 0,
		keystrokeInPageMs: [],
		caretPaintMs: [],
		caretFrameMoves: 0,
		caretPaints: 0,
		caretLookComputes: 0,
		caretLookNodeVisits: 0,
		caretLookOffsetWalks: 0,
		caretCanonicalSteps: 0,
		caretCanonicalWalks: 0,
		caretLookPreviews: 0,
		caretLookParses: 0,
		blockRenderPaths: [],
		mountedBlockCount: 0,
		paintCallPaths: [],
		markMeasurePaths: [],
		islandRebuilds: 0,
		islandKeyScans: 0,
		deleteWindowUnits: 0,
		heightTableBuilds: [],
		neighbourPasses: 0,
		settlePasses: 0
	};
}

/** Line pairs `smallestChanges` trimmed, counted in a dev build only, so nothing of it ships. */
export const changeCuts = { pairsTrimmed: 0 };

// ── Switch and readout ──────────────────────────────────────────────────────

export function enablePerfInstruments(): void {
	if (devChecksOn || isTestProcess) enabled = true;
}

export function disablePerfInstruments(): void {
	enabled = false;
}

export function resetPerfInstruments(): void {
	counters = emptySnapshot();
	keystrokeStart = null;
	caretRequestedAt = null;
}

export function perfEnabled(): boolean {
	return enabled;
}

export function perfSnapshot(): PerfSnapshot {
	return {
		...counters,
		rebuildDepths: { ...counters.rebuildDepths },
		keystrokeInPageMs: [...counters.keystrokeInPageMs],
		caretPaintMs: [...counters.caretPaintMs],
		blockRenderPaths: [...counters.blockRenderPaths],
		paintCallPaths: [...counters.paintCallPaths],
		markMeasurePaths: [...counters.markMeasurePaths],
		heightTableBuilds: [...counters.heightTableBuilds]
	};
}

// ── Recorders ───────────────────────────────────────────────────────────────

export function recordSnapshotClone(bytes: number): void {
	if (!enabled) return;
	counters.snapshotCount++;
	counters.snapshotCloneBytes += bytes;
}

export function recordRebuildDepth(depth: number): void {
	if (!enabled) return;
	counters.rebuildDepths[depth] = (counters.rebuildDepths[depth] ?? 0) + 1;
}

export function recordContainerKindReparse(bytes: number): void {
	if (!enabled) return;
	counters.containerKindReparses++;
	counters.containerReparseBytes += bytes;
}

export function recordOpenerLineRead(): void {
	if (!enabled) return;
	counters.openerLineReads++;
}

export function recordStripLinesRead(lines: number): void {
	if (!enabled) return;
	counters.stripLinesRead += lines;
}

export function recordJoinedChildReads(children: number): void {
	if (!enabled) return;
	counters.joinedChildReads += children;
}

export function recordSiblingsCompared(children: number): void {
	if (!enabled) return;
	counters.siblingsCompared += children;
}

export function recordLinesPaired(lines: number): void {
	if (!enabled) return;
	counters.linesPaired += lines;
}

export function recordLinesLaid(lines: number): void {
	if (!enabled) return;
	counters.linesLaid += lines;
}

export function recordSpliceRead(kept: boolean): void {
	if (!enabled) return;
	if (kept) counters.spliceReadsKept += 1;
	else counters.spliceReads += 1;
}

export function recordTopBlocksMeasured(blocks: number): void {
	if (!enabled) return;
	counters.topBlocksMeasured += blocks;
}

export function recordTopListCopied(blocks: number): void {
	if (!enabled) return;
	counters.topListCopied += blocks;
}

export function recordTextRead(): void {
	if (!enabled) return;
	counters.textReads += 1;
}

export function recordListMarkerReads(items: number): void {
	if (!enabled) return;
	counters.listMarkerReads += items;
}

export function recordParse(ms: number, blockCount: number, bytes: number): void {
	if (!enabled) return;
	counters.parseCount++;
	counters.parseMsTotal += ms;
	counters.parseBlockCount += blockCount;
	counters.parseBytes += bytes;
}

export function recordInlineCompute(): void {
	if (!enabled) return;
	counters.inlineComputeCount++;
}

export function recordInlineScan(): void {
	if (!enabled) return;
	counters.inlineScanCount++;
}

export function recordEveryPluginTable(): void {
	if (!enabled) return;
	counters.everyPluginTableReads++;
}

export function recordInlineTableBuild(): void {
	if (!enabled) return;
	counters.inlineTableBuilds++;
}

export function recordFormatCoverageRead(): void {
	if (!enabled) return;
	counters.formatCoverageReads++;
}

export function recordScreenRead(): void {
	if (!enabled) return;
	counters.screenReads++;
}

export function recordMarkerRunRead(): void {
	if (!enabled) return;
	counters.markerRunReads++;
}

export function recordReferenceWalk(): void {
	if (!enabled) return;
	counters.referenceWalks++;
}

export function recordContainerChordWalk(): void {
	if (!enabled) return;
	counters.containerChordWalks++;
}

export function recordPlacedLookup(): void {
	if (!enabled) return;
	counters.placedLookups++;
}

export function recordByteMapRead(): void {
	if (!enabled) return;
	counters.byteMapReads++;
}

/** Counts a walk whose `root` is a whole document; asks `root` nothing while recording is off. */
export function recordDocumentWalk(root: object): void {
	if (enabled && 'suffix' in root) counters.documentWalks++;
}

export function recordHintRunsLogged(): void {
	if (!enabled) return;
	counters.hintRunsLogged++;
}

export function recordStringsKept(count: number): void {
	if (enabled) counters.stringsKept += count;
}

export function recordKeyAsked(): void {
	if (enabled) counters.keysAsked++;
}

export function recordKeyWriteHeard(): void {
	if (enabled) counters.keyWritesHeard++;
}

export function recordBlockBuilt(): void {
	if (!enabled) return;
	counters.blocksBuilt++;
}

export function recordBlockRead(): void {
	if (!enabled) return;
	counters.blocksRead++;
}

export function setUndoGauge(liveBytes: number, entryCount: number): void {
	if (!enabled) return;
	counters.undoLiveBytes = liveBytes;
	counters.undoEntryCount = entryCount;
}

export function recordBlockRender(ms: number, path?: number[]): void {
	if (!enabled) return;
	counters.blockRenderCount++;
	counters.blockRenderMsTotal += ms;
	if (path) counters.blockRenderPaths.push(path.join(','));
}

export function recordPaintCall(path: readonly number[]): void {
	if (!enabled) return;
	counters.paintCallPaths.push(path.join(','));
}

export function recordMarkMeasure(path: readonly number[]): void {
	if (!enabled) return;
	counters.markMeasurePaths.push(path.join(','));
}

export function recordIslandRebuild(): void {
	if (!enabled) return;
	counters.islandRebuilds++;
}

// One `querySelectorAll` per delete or printable keystroke, even when the block has none.
export function recordIslandKeyScan(): void {
	if (!enabled) return;
	counters.islandKeyScans++;
}

export function recordDeleteWindow(units: number): void {
	if (!enabled) return;
	counters.deleteWindowUnits += units;
}

export function recordHeightTableBuild(path: readonly number[], width: number): void {
	if (!enabled) return;
	counters.heightTableBuilds.push({ path: path.join(','), width });
}

export function recordNeighbourPass(): void {
	if (!enabled) return;
	counters.neighbourPasses++;
}

export function recordSettlePass(): void {
	if (!enabled) return;
	counters.settlePasses++;
}

export function incMountedBlocks(): void {
	if (!enabled) return;
	counters.mountedBlockCount++;
}

export function decMountedBlocks(): void {
	if (!enabled) return;
	counters.mountedBlockCount--;
}

export function markKeystrokeStart(): void {
	if (!enabled) return;
	keystrokeStart = performance.now();
}

export function markKeystrokeSettle(): void {
	if (!enabled || keystrokeStart === null) return;
	counters.keystrokeInPageMs.push(performance.now() - keystrokeStart);
	keystrokeStart = null;
}

export function markCaretRequest(): void {
	if (!enabled || caretRequestedAt !== null) return;
	caretRequestedAt = performance.now();
}

export function recordCaretFrameMove(): void {
	if (!enabled) return;
	counters.caretFrameMoves++;
}

export function countCaretPaint(): void {
	if (!enabled) return;
	counters.caretPaints++;
}

/** One unit of the drawn caret's look work, by the counter it falls under. */
export function recordCaretLook(
	what:
		| 'caretLookComputes'
		| 'caretLookNodeVisits'
		| 'caretLookOffsetWalks'
		| 'caretLookPreviews'
		| 'caretLookParses'
): void {
	if (!enabled) return;
	counters[what]++;
}

export function recordCanonicalCaretCheck(
	what: 'caretCanonicalSteps' | 'caretCanonicalWalks'
): void {
	if (!enabled) return;
	counters[what]++;
}

export function markCaretPaint(): void {
	if (!enabled || caretRequestedAt === null) return;
	counters.caretPaintMs.push(performance.now() - caretRequestedAt);
	caretRequestedAt = null;
}

/**
 * A stand-in for the serialized byte count that never builds the string. Counts UTF-16 code
 * units: exact against `serialize().length`, approximate against on-disk bytes for non-ASCII.
 */
export function docByteLength(doc: DocumentView): number {
	let length = doc.prefix.length + doc.suffix.length;
	for (const child of doc.children) length += child.leadingTrivia.length + child.raw.length;
	return length;
}
