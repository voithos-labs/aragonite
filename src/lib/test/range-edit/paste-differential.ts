// Today's paste against the range-edit core's, one case at a time: the mounted editor pastes
// through its own event routes, and the core answers the same bytes, range and clipboard, landed as
// the byte splice lands it (a closing line under an opener it writes included). `paste-routes`
// decides each row.

import type { Document } from '#lib/core/nodes.js';
import type { SpliceCaret } from '#lib/action-contracts.js';
import type { EditorSelection } from '#lib/selection/primitives.js';
import type { GapCaretPosition } from '#lib/selection/gap-caret.js';
import type { Gesture, Range, RangeEditResult } from '#lib/range-edit/edit-range.js';
import { editRange, wholeBlocksRemovalOf } from '#lib/range-edit/edit-range.js';
import { rangeHost, type Mode } from '#lib/range-edit/host.js';
import { documentLayout } from '#lib/range-edit/layout.js';
import { coverRange, rangeCoverage } from '#lib/selection/range-coverage.js';
import { normalizeCharEndpoint } from '#lib/selection/char-endpoint-snap.js';
import { pathsEqual } from '#lib/selection/path-math.js';
import {
	documentBytes,
	placeAfterBlock,
	placeInBlock,
	placeOfGap,
	placeOverRange,
	wholeBlockBytes,
	type PastePlace
} from '#lib/selection/range-bytes.js';
import { readAsOpened } from '#lib/schema/opened-reading.js';
import type { GrammarView } from '#lib/schema/block-openers.js';
import { changedBytes, changesBetween } from '#lib/tree-operations/byte-changes.js';
import { spliceReading } from '#lib/tree-operations/byte-splice.js';
import { splicedOpenerClosers, withSplicedClosers } from '#lib/tree-operations/spliced-openers.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { offsetPastClosers } from '#lib/tree-operations/written-openers.js';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';
import { dispatchKey, thenDefaultAction } from '#lib/test/harness/settle.js';
import { StubDataTransfer, dispatchClipboardEvent } from '#lib/test/harness/clipboard-events.js';
import { pressHardwareKey } from '#lib/test/harness/insertion-routes.js';
import { heldBy } from './laws';
import { noTransforms } from './test-host';
import { leafWriteLands } from '#lib/editor-actions/paste-coordinator.js';
import { drainDevWarns, takeDevWarns } from '#lib/test/support/warn-gate.js';
import {
	clipboardGesture,
	mountCase,
	pasteGesture,
	pastePlainGesture,
	placeRange,
	shiftPaste,
	runHistory,
	Undetermined,
	type Editor,
	type PasteRoute
} from '../range-laws/gestures';
import { caretOf } from '../range-laws/through-splice';
import { landingAt } from '#lib/selection/range-bytes.js';
import { caretTargetFor } from '#lib/selection/caret-target.js';
import { heldWhileUnchanged } from '#lib/testing/held-while-unchanged.js';

/** How today's editor gets the paste: a route of its own, Ctrl+Shift+V, or a cut by its chord and
 *  then Ctrl+V (or the menu's plain paste) of what the cut wrote, at the caret it left. */
export type DiffRoute =
	| PasteRoute
	| 'plain menu'
	| 'shift key'
	| 'cut then key'
	| 'cut then plain'
	| 'cut then shift key';

/** Where the paste arrives: a caret or range the editor holds, a block focused whole, the gap caret. */
export type Place = EditorSelection | { whole: number[] } | { gap: GapCaretPosition };

export interface PasteCase {
	name?: string;
	source: string;
	mode: Mode;
	via: Place;
	/** The clipboard's `text/plain`, its line endings as another app wrote them. */
	clip: string;
	route: DiffRoute;
	/** The bytes a ruling spells for the case, where the place the paste is named at decides them. */
	pin?: string;
	/** Why the document can say nothing of the case: the paste lands in a block's own draft. */
	drafted?: string;
}

export interface Answer {
	source: string;
	caret: SpliceCaret | null;
	/** Today's side: the selection and gap caret the editor holds after the paste. */
	held?: string;
}

export interface PasteRow extends PasteCase {
	/** The bytes the core was handed; null where the editor keeps the gesture (a cell rectangle). */
	range: Range | null;
	/** Where the editor's own place readers say the paste goes, which the core is handed. */
	place?: PastePlace | null;
	/** Whether the core named the paste one write of one text block, which the editor commits as
	 *  that block's own write. */
	coreLeaf?: boolean;
	/** Whether that write lands the core's bytes, so the editor takes it (`leafWriteLands`). */
	coreLeafLands?: boolean;
	today: Answer | { undetermined: string };
	/** The core's answer as the byte splice lands it, and before, where a closer changed it. */
	core: Answer | { threw: string } | null;
	coreRaw?: Answer;
	/** A cut's paste back with the editor's own entry beside its text. */
	coreOwn?: Answer;
	/** For a cut first: the clipboard it wrote, and whether its bytes were the core's cut. */
	cut?: { clip: string; sameAsCore: boolean };
	/** For a row whose bytes agree: whether the core's caret lands where today's does. */
	landsSame?: boolean;
	/** Whether one undo gave back the bytes the paste started from; unset for a cut first. */
	undone?: boolean;
	/** The dev checks today's paste, and the undo after it, fired. */
	warns: string[];
	verdict: 'same' | 'bytes' | 'caret' | 'undetermined' | 'no core' | 'core threw';
}

const LF = (text: string) => text.replace(/\r\n?/g, '\n');
const CUTS: readonly DiffRoute[] = ['cut then key', 'cut then plain', 'cut then shift key'];

/** Where the paste goes, by the readers the editor's own paste entry asks; null for a rectangle
 *  of cells. */
function placeFor(doc: Document, source: string, via: Place, mode: Mode): PastePlace | null {
	const laid = measured(doc);
	const bytes = documentBytes({
		version: () => 0,
		doc: () => doc,
		source: () => source,
		measured: () => laid,
		vouch: () => true,
		hold: heldWhileUnchanged(() => source)
	});
	if ('whole' in via) return placeAfterBlock(bytes, via.whole);
	if ('gap' in via) return placeOfGap(bytes, via.gap);
	const { anchor, focus } = via;
	const cells = anchor.cellCoordinate || focus.cellCoordinate;
	if (pathsEqual(anchor.path, focus.path) && !cells) {
		const [start, end] = [anchor.offset, focus.offset].sort((x, y) => x - y);
		return placeInBlock(bytes, anchor.path, start, end, mode === 'live');
	}
	const snapped = (point: typeof anchor, other: typeof anchor) =>
		point.cellCoordinate || pathsEqual(point.path, other.path)
			? point
			: normalizeCharEndpoint(doc, point, other.path);
	const covered = coverRange(doc, snapped(anchor, focus), snapped(focus, anchor));
	return placeOverRange(bytes, rangeCoverage(doc, covered));
}

/** The core's answer to `gesture` on `source`, as the editor's grammar reads it, and that answer
 *  once the byte splice writes the closers its changes need. */
export function coreAnswer(
	source: string,
	range: Range,
	gesture: Gesture,
	mode: Mode,
	grammar: GrammarView
): { raw: RangeEditResult; landed: Answer; lands?: boolean } {
	const reading = fixtureReading({ grammar }, mode);
	const doc = readAsOpened(source, { grammar, scope: 'document' }) as Document;
	const laid = measured(doc);
	const layout = documentLayout(laid);
	// An emptied document opens with no block here, where the editor holds an empty paragraph: the
	// host then reads every answer from its bytes, and nothing is landed through the splice.
	const empty = doc.children.length === 0;
	const current = empty ? undefined : { source, measured: laid, layout };
	const host = noTransforms(rangeHost(reading, current));
	const raw = editRange(source, range, gesture, mode, host);
	const lands = !!raw.leaf && leafWriteLands(doc, raw.leaf.path, raw.leaf.raw, grammar);
	if (empty || raw.source === '')
		return { raw, landed: { source: raw.source, caret: raw.caret }, lands };
	const changes = changesBetween(source, raw.source);
	const read = spliceReading(measured(doc), source, changes, grammar);
	const closers = read ? splicedOpenerClosers(measured(doc), source, changes, read, grammar) : [];
	const made = withSplicedClosers(source, changes, closers);
	const written = changedBytes(source, 0, source.length, made);
	const caret = { ...raw.caret, at: offsetPastClosers(raw.caret.at, closers) };
	return { raw, landed: { source: written, caret }, lands };
}

/** One case through today's editor and through the core, in a fresh mount. */
export async function diffCase(input: PasteCase): Promise<PasteRow> {
	const editor = mountCase(input.source, input.mode);
	const row: PasteRow = {
		...input,
		range: null,
		today: { undetermined: '' },
		core: null,
		warns: [],
		verdict: 'undetermined'
	};
	try {
		await editor.settle();
		drainDevWarns();
		const grammar = editor.instance.__test.getGrammar();
		const doc = editor.instance.__test.getDocument() as Document;
		const before = editor.source();
		row.place = placeFor(doc, before, input.via, input.mode);
		row.range = row.place?.range ?? null;
		if (!(await place(editor, input.via))) {
			row.today = { undetermined: 'unplaceable' };
			return row;
		}
		row.today = await todayAnswer(editor, input, row);
		if (!CUTS.includes(input.route) && editor.source() !== before) {
			await runHistory(editor, 'undo');
			row.undone = editor.source() === before;
		}
		row.warns = [...new Set(takeDevWarns().map((w) => w.tag))];
		if (row.place) row.core = coreSide(before, row.place, input, grammar, row);
	} catch (error) {
		if (!(error instanceof Undetermined)) throw error;
		row.today = { undetermined: error.message };
	} finally {
		await editor.destroy();
	}
	row.verdict = verdictOf(row);
	if (row.verdict === 'caret') row.landsSame = await landsSame(row);
	return row;
}

const heldOf = (editor: Editor) =>
	JSON.stringify([editor.instance.__test.getPathSelection(), editor.instance.__test.getGapCaret()]);

/** Whether the core's caret, put down by the byte splice's landing in a fresh editor over today's
 *  bytes, is where today's paste left its caret. */
async function landsSame(row: PasteRow): Promise<boolean> {
	const today = row.today as Answer & { held?: string };
	const caret = (row.core as Answer).caret;
	if (!caret) return false;
	const fresh = mountCase(today.source, row.mode);
	try {
		await fresh.settle();
		const landing = landingAt(measured(fresh.instance.__test.getDocument()), caret);
		if (!landing) return false;
		// A gap caret is held, not put down by any call a test has: compare what would be held.
		if ('gapCaret' in landing) return JSON.stringify([null, landing.gapCaret]) === today.held;
		if ('anchor' in landing)
			await fresh.instance.__test.setPathSelection(landing).catch(() => false);
		else if (!('gapCaret' in landing)) {
			const target = caretTargetFor(fresh.instance.__test.getDocument(), landing);
			if (target)
				fresh.instance.__test.getBlockComponent([...target.leafPath])?.focus(target.offset);
		}
		await fresh.settle();
		return heldOf(fresh) === today.held;
	} finally {
		await fresh.destroy();
	}
}

/** Puts the editor's selection at `via`: a block focused whole, the gap caret by the arrow that
 *  stops at it, or a caret or range. */
async function place(editor: Editor, via: Place): Promise<boolean> {
	if ('whole' in via) {
		editor.instance.__test.getBlockComponent(via.whole)?.focus(0);
		await editor.settle();
		return document.activeElement !== document.body;
	}
	if (!('gap' in via)) return (await placeRange(editor, via)) || placeByBlock(editor, via);
	const { parentPath, index } = via.gap;
	const reached = () =>
		JSON.stringify(editor.instance.__test.getGapCaret()) === JSON.stringify(via.gap);
	for (const [at, key] of [
		[index, 'ArrowUp'],
		[index - 1, 'ArrowDown'],
		[index, 'ArrowLeft'],
		[index - 1, 'ArrowRight']
	] as const) {
		const block = at >= 0 && editor.instance.__test.getBlockComponent([...parentPath, at]);
		if (!block) continue;
		block.focus(key === 'ArrowUp' || key === 'ArrowLeft' ? 0 : Number.MAX_SAFE_INTEGER);
		await editor.settle();
		await pressHardwareKey(document.activeElement as HTMLElement, { key });
		await editor.settle();
		if (reached()) return true;
	}
	return false;
}

/** A caret or range in a block whose text the native range can't reach in jsdom (a cell, a math
 *  block's source): the block's own focus, then the editor's selection call. */
async function placeByBlock(editor: Editor, via: EditorSelection): Promise<boolean> {
	editor.instance.__test.getBlockComponent(via.anchor.path)?.focus(via.anchor.offset);
	await editor.settle();
	if (via.anchor.offset !== via.focus.offset || !pathsEqual(via.anchor.path, via.focus.path)) {
		await editor.instance.__test.setPathSelection(via).catch(() => false);
		await editor.settle();
	}
	return JSON.stringify(editor.instance.__test.getPathSelection()) === JSON.stringify(via);
}

async function todayAnswer(editor: Editor, input: PasteCase, row: PasteRow): Promise<Answer> {
	if (CUTS.includes(input.route)) {
		const written = await clipboardGesture(editor, 'cut', 'key');
		const clip = written['text/plain'] ?? '';
		row.cut = { clip, sameAsCore: true };
		row.clip = clip;
		const cutSource = editor.source();
		if (row.range) {
			const grammar = editor.instance.__test.getGrammar();
			const cut = coreAnswer(row.source, row.range, 'cut', input.mode, grammar);
			row.cut.sameAsCore = cut.landed.source === cutSource && cut.raw.clipboard === clip;
		}
		if (input.route === 'cut then plain') await pastePlainGesture(editor, clip);
		else if (input.route === 'cut then shift key') await shiftPaste(editor, clip);
		else await pasteGesture(editor, { 'text/plain': clip }, 'key');
	} else if (input.route === 'plain menu') await pastePlainGesture(editor, input.clip);
	else if (input.route === 'shift key') await shiftPaste(editor, input.clip);
	else if ('whole' in input.via || 'gap' in input.via) {
		// A block focused whole and the gap caret hold no text, so the chord is the only route in.
		const at = document.activeElement as HTMLElement;
		await thenDefaultAction(dispatchKey(at, { key: 'v', ctrlKey: true }), () =>
			dispatchClipboardEvent(at, 'paste', new StubDataTransfer({ 'text/plain': input.clip }))
		);
		await editor.settle();
		await editor.settle();
	} else await pasteGesture(editor, { 'text/plain': input.clip }, input.route as PasteRoute);
	return { source: editor.source(), caret: caretOf(editor), held: heldOf(editor) };
}

function coreSide(
	source: string,
	place: PastePlace,
	input: PasteCase,
	grammar: GrammarView,
	row: PasteRow
): Answer | { threw: string } {
	const { range, ...held } = place;
	try {
		let answer: ReturnType<typeof coreAnswer>;
		if (CUTS.includes(input.route)) {
			const cut =
				'whole' in input.via
					? wholeCut(source, input.via.whole, input.mode, grammar, row.cut?.clip ?? '')
					: coreAnswer(source, range, 'cut', input.mode, grammar);
			const at = { from: cut.raw.caret.at, to: cut.raw.caret.at };
			const text = LF(cut.raw.clipboard ?? '');
			const plain = input.route !== 'cut then key';
			const left = heldBy(cut.raw.caret);
			answer = coreAnswer(cut.raw.source, at, { paste: text, plain, ...left }, input.mode, grammar);
			const own = { paste: text, plain, ...left, own: cut.raw.own };
			row.coreOwn = coreAnswer(cut.raw.source, at, own, input.mode, grammar).landed;
			// A cut pasted back by its chord carries the editor's own entry; a plain paste declines it.
			if (!plain) answer = { ...answer, landed: row.coreOwn };
		} else {
			const plain = input.route === 'plain menu' || input.route === 'shift key';
			answer = coreAnswer(
				source,
				range,
				{ paste: LF(input.clip), plain, ...held },
				input.mode,
				grammar
			);
		}
		if (answer.raw.source !== answer.landed.source) row.coreRaw = answer.raw;
		row.coreLeaf = answer.raw.leaf !== undefined;
		row.coreLeafLands = answer.lands;
		return answer.landed;
	} catch (error) {
		return { threw: (error as Error).message };
	}
}

/** Whether the case's range runs across blocks, where the editor removes and then pastes. */
export function acrossBlocks({ range, via }: PasteRow): boolean {
	if (!range || range.from === range.to || 'whole' in via || 'gap' in via) return false;
	const cells = via.anchor.cellCoordinate || via.focus.cellCoordinate;
	return !cells && !pathsEqual(via.anchor.path, via.focus.path);
}

/** A block focused whole cut by its chord: the core's whole-block removal, and the block's text the
 *  chord wrote. */
function wholeCut(source: string, path: number[], mode: Mode, grammar: GrammarView, clip: string) {
	const doc = readAsOpened(source, { grammar, scope: 'document' }) as Document;
	const laid = measured(doc);
	const layout = documentLayout(laid);
	const host = rangeHost(fixtureReading({ grammar }, mode), { source, measured: laid, layout });
	const range = wholeBlockBytes(doc, layout, path)!;
	return { raw: { ...wholeBlocksRemovalOf(source, range, 'cut', mode, host), clipboard: clip } };
}

function verdictOf(row: PasteRow): PasteRow['verdict'] {
	if ('undetermined' in row.today) return 'undetermined';
	if (!row.core) return 'no core';
	if ('threw' in row.core) return 'core threw';
	if (row.today.source !== row.core.source) return 'bytes';
	const [a, b] = [row.today.caret, row.core.caret];
	return a?.at === b?.at && a?.holds === b?.holds ? 'same' : 'caret';
}
