/**
 * Shared keystroke-latency measurement for the perf specs. The reporting harness
 * (`typing-latency`) and the gate (`perf-gate`) measure the same way and must not drift apart,
 * so "type into a loaded fixture and time each keystroke" is defined once, here.
 */

import { type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { EditorPage } from '../../editor-page';
import type { PresentationMode } from '../../../presentation-mode';
import {
	generateFixture,
	generateDeepNested,
	deepNestedLeafPath,
	type FixtureShape
} from '../../../test/perf/fixtures/generate';

const LOAD_TIMEOUT_MS = 480_000;
const KEYSTROKE_TIMEOUT_MS = 60_000;

// A container-first fixture gets a paragraph in front, since block 0 is always mounted:
// `focusBlockEnd(0)` would aim at an unmounted last child.
const NEEDS_PROSE_TARGET: ReadonlySet<FixtureShape> = new Set([
	'nested-containers',
	'table-heavy',
	'giant-single-list',
	'giant-single-blockquote',
	'giant-single-table'
]);
// The trailing newline plus the separator leaves a blank line after the paragraph, so it
// parses as a block of its own in front of the container.
const PROSE_TARGET = 'perf cursor target\n';

export interface LatencyMeasurement {
	loadMs: number;
	samples: number[];
	p50Ms: number;
	p95Ms: number;
}

export interface DeepTypingMeasurement extends LatencyMeasurement {
	// Measured over a short counted burst, separate from the timed loop.
	rendersPerKeystroke: number;
	rebuildDepths: Record<number, number>;
}

// `getSource()` serializes the whole document on every poll, which at 10MB costs more than the
// latency measured; summing the raw lengths sees the same commit without building the string.
export function docLengthInPage(): number {
	const doc = (window as any).__test.getDocument();
	let length = doc.prefix.length + doc.suffix.length;
	for (const child of doc.children) length += child.leadingTrivia.length + child.raw.length;
	return length;
}

export async function waitForDocLength(page: Page, min: number, timeout: number): Promise<void> {
	await page.waitForFunction(
		({ fnSrc, min }) => (new Function(`return (${fnSrc})();`)() as number) >= min,
		{ fnSrc: docLengthInPage.toString(), min },
		{ timeout, polling: 16 }
	);
}

// Sees the same commit as `docLengthInPage` at constant cost, so rows with many blocks do not add
// the harness's own summing cost (`docs/design/performance.md`).
export async function waitForBlock0Len(page: Page, min: number, timeout: number): Promise<void> {
	await page.waitForFunction(
		(min) => {
			const c = (window as any).__test.getDocument().children[0];
			return c ? c.leadingTrivia.length + c.raw.length >= min : false;
		},
		min,
		{ timeout, polling: 16 }
	);
}

/** How every perf row reports, defined once: a console line the run log is read for, and a
 *  JSON file under `perf-results/`. */
export function writePerfResult(consolePrefix: string, fileStem: string, result: object): void {
	const line = JSON.stringify(result);
	console.log(`${consolePrefix} ${line}`);
	mkdirSync('perf-results', { recursive: true });
	writeFileSync(`perf-results/${fileStem}.json`, line + '\n');
}

export function percentileMs(samples: number[], p: number): number {
	const sorted = [...samples].sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

export interface DocumentTypingMeasurement extends LatencyMeasurement {
	/** Widgets matching the row's `requireWidget`, counted on the loaded document. */
	mountedWidgets?: number;
}

// ── Measurement steps ───────────────────────────────────────────────────────
// Every measure function below puts these together in its own order; the sequence of awaits is
// the measurement, so a step moves or appears only alongside a fresh baseline.

async function loadFixture(page: Page, editor: EditorPage, fixture: string): Promise<number> {
	const loadStart = performance.now();
	await page.evaluate((content) => (window as any).__test.setSource(content), fixture);
	// serialize() may trim trailing whitespace, so wait on the trimmed length.
	await waitForDocLength(page, fixture.replace(/\s+$/, '').length, LOAD_TIMEOUT_MS);
	await editor.waitForRenderFlush();
	return performance.now() - loadStart;
}

/** A keystroke into an unmounted block lands on `<body>`, so the wait would time out instead of
 *  reporting. */
async function assertMounted(page: Page, path: number[], what: string): Promise<void> {
	const mounted = await page.evaluate(
		(path) => (window as any).__test.isBlockMounted(path) as boolean,
		path
	);
	if (!mounted) {
		throw new Error(`${what} ${JSON.stringify(path)} is not mounted, windowing left it off-window`);
	}
}

function leafRawLength(page: Page, path: number[]): Promise<number> {
	return page.evaluate((path) => {
		let node = (window as any).__test.getDocument();
		for (const index of path) node = node.children[index];
		return node.raw.length as number;
	}, path);
}

/** Block 0's bytes, blank lines included. Runs in the page. */
function block0LengthInPage(): number {
	const block = (window as any).__test.getDocument().children[0];
	return block.leadingTrivia.length + block.raw.length;
}

const block0Length = (page: Page): Promise<number> => page.evaluate(block0LengthInPage);

/** One `x` per sample, each timed to block 0 growing by one character, which it must whichever
 *  child took the keystroke, since the rebuild carries it up to the root. */
async function sampleKeystrokes(
	page: Page,
	editor: EditorPage,
	base0: number,
	keystrokes: number
): Promise<number[]> {
	const samples: number[] = [];
	for (let i = 1; i <= keystrokes; i++) {
		const keyStart = performance.now();
		await editor.typeSlowly('x');
		await waitForBlock0Len(page, base0 + i, KEYSTROKE_TIMEOUT_MS);
		samples.push(performance.now() - keyStart);
	}
	return samples;
}

/**
 * Types at the end of block 0 on a page the caller navigated to, so a plugins-route row and an
 * editor-route row measure the same way. `requireWidget` fails a row whose plugin is not running.
 */
export async function measureTypingIntoDocument(
	page: Page,
	editor: EditorPage,
	fixture: string,
	keystrokes: number,
	requireWidget?: string
): Promise<DocumentTypingMeasurement> {
	const loadMs = await loadFixture(page, editor, fixture);

	// Counted before typing: the mounted widgets are what the per-keystroke work runs over, so
	// a row that measured none measured something else entirely.
	let mountedWidgets: number | undefined;
	if (requireWidget !== undefined) {
		mountedWidgets = await page.locator(requireWidget).count();
		if (mountedWidgets === 0)
			throw new Error(
				`no ${requireWidget} mounted: the inline syntax handler is not live on this route`
			);
	}

	await editor.focusBlockEnd(0);
	await assertMounted(page, [0], 'perf target block');
	const base0 = await block0Length(page);
	const samples = await sampleKeystrokes(page, editor, base0, keystrokes);

	return {
		loadMs,
		samples,
		p50Ms: percentileMs(samples, 50),
		p95Ms: percentileMs(samples, 95),
		mountedWidgets
	};
}

/**
 * `mode` is the presentation mode the route starts in, a variable rather than a second
 * measurement, so a mode that made a keystroke cost more shows in the same samples.
 */
export async function measureTypingLatency(
	page: Page,
	editor: EditorPage,
	shape: FixtureShape,
	bytes: number,
	keystrokes: number,
	mode: PresentationMode = 'source'
): Promise<LatencyMeasurement> {
	await editor.goto(mode === 'source' ? '' : `?presentationMode=${mode}`);
	return measureTypingIntoDocument(page, editor, typingFixture(shape, bytes), keystrokes);
}

/** The document {@link measureTypingLatency} types into, at the end of its block 0. */
export function typingFixture(shape: FixtureShape, bytes: number): string {
	const fixture = generateFixture(shape, bytes);
	return NEEDS_PROSE_TARGET.has(shape) ? PROSE_TARGET + '\n' + fixture : fixture;
}

/** A JavaScript fence of `lines` lines, then a paragraph, as one document. */
function codeFenceFixture(lines: number): string {
	const body = Array.from({ length: lines }, (_, i) => `const value${i} = compute(${i}, "row");`);
	return '```js\n' + body.join('\n') + '\n```\n\nafter\n';
}

/**
 * Letters typed at the end of a fence's last line, in live mode, where the fence lines hide; the
 * harness highlights it through the package, as 0.11.5's did through the core.
 */
export async function measureCodeFenceTyping(
	page: Page,
	editor: EditorPage,
	lines: number,
	keystrokes: number
): Promise<LatencyMeasurement> {
	await editor.goto('?presentationMode=live');
	const fixture = codeFenceFixture(lines);
	const loadMs = await loadFixture(page, editor, fixture);
	const lastLineEnd = fixture.indexOf('\n```\n');
	await page.evaluate(
		(offset) => (window as any).__test.parkCaretInBlockComponent([0], offset),
		lastLineEnd
	);
	const base0 = await block0Length(page);
	const samples = await sampleKeystrokes(page, editor, base0, keystrokes);
	return { loadMs, samples, p50Ms: percentileMs(samples, 50), p95Ms: percentileMs(samples, 95) };
}

/**
 * {@link measureTypingLatency} with a listener that asks where the edited block starts on every
 * edit, the way a plugin following the caret does. A row whose listener placed no byte fails.
 */
export async function measureTypingWithPositionReads(
	page: Page,
	editor: EditorPage,
	shape: FixtureShape,
	bytes: number,
	keystrokes: number
): Promise<LatencyMeasurement> {
	await editor.goto('');
	const loadMs = await loadFixture(page, editor, generateFixture(shape, bytes));
	await editor.focusBlockEnd(0);
	await assertMounted(page, [0], 'perf target block');
	const base0 = await block0Length(page);
	await page.evaluate(() => (window as any).__test.startPositionReads());
	const samples = await sampleKeystrokes(page, editor, base0, keystrokes);
	const reads: (number | null)[] = await page.evaluate(() =>
		(window as any).__test.stopPositionReads()
	);
	if (reads.length < keystrokes || reads.includes(null)) {
		throw new Error(`the listener placed ${reads.length} bytes over ${keystrokes} keystrokes`);
	}
	return { loadMs, samples, p50Ms: percentileMs(samples, 50), p95Ms: percentileMs(samples, 95) };
}

/**
 * Letters typed at the end of block 0 alone, then with `pins` elements held over the blocks on
 * screen (`view.pin`), each moved past every letter. A row with none of them showing fails.
 */
export async function measureTypingWithPins(
	page: Page,
	editor: EditorPage,
	bytes: number,
	keystrokes: number,
	pins: number
): Promise<{ alone: LatencyMeasurement; pinned: LatencyMeasurement }> {
	await editor.goto('');
	const loadMs = await loadFixture(page, editor, generateFixture('many-small-blocks', bytes));
	await editor.focusBlockEnd(0);
	await assertMounted(page, [0], 'perf target block');
	const typed = async (): Promise<LatencyMeasurement> => {
		const samples = await sampleKeystrokes(page, editor, await block0Length(page), keystrokes);
		return { loadMs, samples, p50Ms: percentileMs(samples, 50), p95Ms: percentileMs(samples, 95) };
	};
	const alone = await typed();
	await page.evaluate((count) => (window as any).__test.view.pins(count, 600), pins);
	const pinned = await typed();
	const shown = await page.evaluate(() => (window as any).__test.view.pinsShown());
	if (shown !== pins) throw new Error(`${shown} of ${pins} pins showed after the keystrokes`);
	return { alone, pinned };
}

/**
 * The first letter of a paragraph Enter just opened under block 0, timed alone and then with the
 * position listener of {@link measureTypingWithPositionReads}; each sample's Enter and letter are undone.
 */
export async function measureNewParagraphLetter(
	page: Page,
	editor: EditorPage,
	shape: FixtureShape,
	bytes: number,
	letters: number
): Promise<{ loadMs: number; alone: LatencyMeasurement; reading: LatencyMeasurement }> {
	await editor.goto('');
	const loadMs = await loadFixture(page, editor, generateFixture(shape, bytes));
	const count = await page.evaluate(topLevelCountInPage);
	const sample = async (): Promise<number[]> => {
		const samples: number[] = [];
		for (let i = 0; i < letters; i++) {
			await editor.focusBlockEnd(0);
			await page.keyboard.press('Enter');
			await waitForTopLevelCount(page, count + 1);
			const keyStart = performance.now();
			await editor.typeSlowly('x');
			await page.waitForFunction(
				() => (window as any).__test.getDocument().children[1].raw.startsWith('x'),
				undefined,
				{ timeout: KEYSTROKE_TIMEOUT_MS, polling: 16 }
			);
			samples.push(performance.now() - keyStart);
			// The letter and the Enter are undo entries of their own, or one, by the typing pause.
			for (let undo = 0; undo < 3 && (await page.evaluate(topLevelCountInPage)) !== count; undo++) {
				await editor.undo();
			}
			await waitForTopLevelCount(page, count);
		}
		return samples;
	};
	const measured = (samples: number[]): LatencyMeasurement => ({
		loadMs,
		samples,
		p50Ms: percentileMs(samples, 50),
		p95Ms: percentileMs(samples, 95)
	});
	const alone = await sample();
	await page.evaluate(() => (window as any).__test.startPositionReads());
	const reading = await sample();
	const reads: (number | null)[] = await page.evaluate(() =>
		(window as any).__test.stopPositionReads()
	);
	// An undo's edit names no block, so only the letters' reads count: each placed the new block.
	const placed = reads.filter((at) => at !== null && at > 0).length;
	if (placed !== letters) {
		throw new Error(`the listener placed ${placed} new paragraphs over ${letters} letters`);
	}
	return { loadMs, alone: measured(alone), reading: measured(reading) };
}

/**
 * The inside-a-container companion to {@link measureTypingLatency}. The caret sits on the first
 * child, always mounted, whose keystroke moves the container's opening line.
 */
export async function measureContainerInteriorTyping(
	page: Page,
	editor: EditorPage,
	shape: FixtureShape,
	leafPath: number[],
	bytes: number,
	keystrokes: number
): Promise<LatencyMeasurement> {
	await editor.goto();
	const fixture = generateFixture(shape, bytes);

	const loadMs = await loadFixture(page, editor, fixture);
	await assertMounted(page, leafPath, 'container interior');

	// Asking for an offset past the child's own length falls back to the end in
	// focusBlockAtPath, so the caret sits at that child's end whatever it contains.
	await editor.focusBlockAtPath(leafPath, Number.MAX_SAFE_INTEGER);
	const base0 = await block0Length(page);
	const leafBefore = await leafRawLength(page, leafPath);
	const samples = await sampleKeystrokes(page, editor, base0, keystrokes);

	// Block 0 grows wherever in the container a key lands, so only the target leaf proves the row
	// timed typing there.
	const typed = (await leafRawLength(page, leafPath)) - leafBefore;
	if (samples.length === 0 || typed !== keystrokes) {
		throw new Error(
			`container interior ${JSON.stringify(leafPath)} took ${typed} of ${keystrokes} keystrokes`
		);
	}
	return {
		loadMs,
		samples,
		p50Ms: percentileMs(samples, 50),
		p95Ms: percentileMs(samples, 95)
	};
}

/**
 * The deep-nesting companion to {@link measureTypingLatency}: the deepest child pays for
 * rebuilding the raw text of every block above it, which the rebuild carries up to block 0.
 */
export async function measureDeepNestedTyping(
	page: Page,
	editor: EditorPage,
	depth: number,
	bytesPerLevel: number,
	keystrokes: number
): Promise<DeepTypingMeasurement> {
	await editor.goto();
	const fixture = generateDeepNested(depth, bytesPerLevel);

	const loadMs = await loadFixture(page, editor, fixture);

	const leafPath = deepNestedLeafPath(depth);
	await assertMounted(page, leafPath, 'deep leaf');

	// Past the end, so focusBlockAtPath falls back to the end of that child, which is the target.
	await editor.focusBlockAtPath(leafPath, bytesPerLevel);
	const base0 = await block0Length(page);
	const samples = await sampleKeystrokes(page, editor, base0, keystrokes);

	// Counted but not timed: the render count tells rebuilding apart from a cascade of renders, and
	// counting would distort the timings above.
	await page.evaluate(() => {
		(window as any).__test.perf.enable();
		(window as any).__test.perf.reset();
	});
	const burst = 5;
	const burstBase = base0 + keystrokes;
	for (let i = 1; i <= burst; i++) {
		await editor.typeSlowly('x');
		await waitForBlock0Len(page, burstBase + i, KEYSTROKE_TIMEOUT_MS);
	}
	const snap = await page.evaluate(() => (window as any).__test.perf.snapshot());

	return {
		loadMs,
		samples,
		p50Ms: percentileMs(samples, 50),
		p95Ms: percentileMs(samples, 95),
		rendersPerKeystroke: snap.blockRenderCount / burst,
		rebuildDepths: snap.rebuildDepths
	};
}

export interface ArrivalMeasurement {
	loadMs: number;
	fromAbove: number[];
	fromBelow: number[];
}

/** Whether the caret's focus sits in the top-level block at `index`. */
async function waitForCaretInBlock(page: Page, index: number): Promise<void> {
	await page.waitForFunction(
		(i) => (window as any).__test.getSelection()?.focus.path[0] === i,
		index,
		{ timeout: KEYSTROKE_TIMEOUT_MS }
	);
}

/**
 * Times a vertical arrow into block 1 from block 0 above and block 2 below. The caret goes back by
 * placement, since an arrow from a multi-line target can land on a line inside it.
 */
export async function measureVerticalArrival(
	page: Page,
	editor: EditorPage,
	fixture: string,
	arrivals: number
): Promise<ArrivalMeasurement> {
	const loadMs = await loadFixture(page, editor, fixture);
	await assertMounted(page, [1], 'arrival target block');

	const timeArrivals = async (
		from: number,
		toward: string,
		placeBack: () => Promise<void>
	): Promise<number[]> => {
		const samples: number[] = [];
		for (let i = 0; i < arrivals; i++) {
			await placeBack();
			await waitForCaretInBlock(page, from);
			const keyStart = performance.now();
			await page.keyboard.press(toward);
			await waitForCaretInBlock(page, 1);
			samples.push(performance.now() - keyStart);
		}
		return samples;
	};

	const fromAbove = await timeArrivals(0, 'ArrowDown', () => editor.focusBlockEnd(0));
	const fromBelow = await timeArrivals(2, 'ArrowUp', () => editor.focusBlockStart(2));
	return { loadMs, fromAbove, fromBelow };
}

/** The top-level block count: one read, whatever the document's size. Runs in the page. */
function topLevelCountInPage(): number {
	return (window as any).__test.getDocument().children.length;
}

/** Whether the document has exactly `count` top-level blocks. */
async function waitForTopLevelCount(page: Page, count: number): Promise<void> {
	await page.waitForFunction(
		(n) => (window as any).__test.getDocument().children.length === n,
		count,
		{ timeout: KEYSTROKE_TIMEOUT_MS, polling: 16 }
	);
}

/**
 * Enter at the end of block 0 splits off an empty block and Backspace merges it back, alternating;
 * each rebuilds the whole windowing model, which a typed character never does.
 */
export async function measureStructuralRebuild(
	page: Page,
	editor: EditorPage,
	shape: FixtureShape,
	bytes: number,
	edits: number
): Promise<LatencyMeasurement> {
	await editor.goto();
	const loadMs = await loadFixture(page, editor, generateFixture(shape, bytes));
	await editor.focusBlockEnd(0);
	await assertMounted(page, [0], 'structural edit target block');
	const baseCount = await page.evaluate(topLevelCountInPage);

	const samples: number[] = [];
	for (let i = 0; i < edits; i++) {
		const isSplit = i % 2 === 0;
		const editStart = performance.now();
		await page.keyboard.press(isSplit ? 'Enter' : 'Backspace');
		await waitForTopLevelCount(page, isSplit ? baseCount + 1 : baseCount);
		samples.push(performance.now() - editStart);
	}

	return {
		loadMs,
		samples,
		p50Ms: percentileMs(samples, 50),
		p95Ms: percentileMs(samples, 95)
	};
}

/** Copies of a range across `items` items of a giant list, from item `item` down, each timed from
 *  the copy command to its return: the copy writes before anything awaits. */
export async function measureListCopy(
	page: Page,
	editor: EditorPage,
	bytes: number,
	item: number,
	items: number,
	copies: number
): Promise<LatencyMeasurement> {
	await editor.goto();
	const loadMs = await loadFixture(page, editor, generateFixture('giant-single-list', bytes));
	const leaf = [0, item, 0];
	await assertMounted(page, leaf, 'list item');
	await editor.focusBlockAtPath(leaf, 0);
	for (let i = 0; i < items; i++) await page.keyboard.press('Shift+ArrowDown');
	await editor.waitForCrossBlock(true);
	const samples: number[] = [];
	for (let i = 0; i < copies; i++) samples.push(await timedCopy(page));
	return {
		loadMs,
		samples,
		p50Ms: percentileMs(samples, 50),
		p95Ms: percentileMs(samples, 95)
	};
}

// ── Edits inside a giant container ──────────────────────────────────────────

export type GiantContainer = 'giant-single-list' | 'giant-single-blockquote' | 'giant-single-table';

/** Where child `child` of each giant container fixture sits: the text block a caret takes in it,
 *  and the source line its text starts on. */
const CONTAINER_CHILD: Record<
	GiantContainer,
	{ leaf: (child: number) => number[]; line: (child: number) => number }
> = {
	'giant-single-list': { leaf: (c) => [0, c, 0], line: (c) => c },
	'giant-single-blockquote': { leaf: (c) => [0, c], line: (c) => 2 * c },
	// The header is row 0 and the delimiter line follows it, so body row `c` sits on line `c + 1`.
	'giant-single-table': { leaf: (c) => [0, c, 2], line: (c) => c + 1 }
};

/** How far below today's edit the splice makes the same edit, on bytes today's left alone. */
const SPLICE_CHILDREN_BELOW = 8;

/** A byte as a line and a column, counted from the line's end when it sits nearer that end, so
 *  it lands alike on another line of the fixture whatever that line's length. */
interface LinePlace {
	line: number;
	column: number;
	fromEnd: boolean;
}

interface LineEdit {
	from: LinePlace;
	to: LinePlace;
	insert: string;
}

/** The edit that turned `before` into `after`, its two ends placed by line. Runs in the page. */
function lineEditOf(before: string, after: string): LineEdit {
	const shorter = Math.min(before.length, after.length);
	let from = 0;
	while (from < shorter && before[from] === after[from]) from++;
	let tail = 0;
	while (
		tail < shorter - from &&
		before[before.length - 1 - tail] === after[after.length - 1 - tail]
	)
		tail++;
	const place = (at: number): LinePlace => {
		let line = 0;
		let start = 0;
		for (;;) {
			const end = before.indexOf('\n', start);
			if (end < 0 || end >= at) {
				const length = (end < 0 ? before.length : end) - start;
				const column = at - start;
				return column * 2 > length
					? { line, column: length - column, fromEnd: true }
					: { line, column, fromEnd: false };
			}
			line++;
			start = end + 1;
		}
	};
	return {
		from: place(from),
		to: place(before.length - tail),
		insert: after.slice(from, after.length - tail)
	};
}

/** `edit` made again `lines` lines below where it was made, in `source`, the bytes it left: the
 *  new bytes and the caret after the insert. Runs in the page. */
function lineEditAt(
	source: string,
	edit: LineEdit,
	lines: number
): { next: string; caret: number } {
	// The lines `edit` added or took, since `lines` counts the lines before it was made.
	const moved = edit.insert.split('\n').length - 1 - (edit.to.line - edit.from.line);
	const byteOf = ({ line, column, fromEnd }: LinePlace): number => {
		let start = 0;
		for (let i = 0; i < line + lines + moved; i++) start = source.indexOf('\n', start) + 1;
		const end = source.indexOf('\n', start);
		return fromEnd ? (end < 0 ? source.length : end) - column : start + column;
	};
	const from = byteOf(edit.from);
	return {
		next: source.slice(0, from) + edit.insert + source.slice(byteOf(edit.to)),
		caret: from + edit.insert.length
	};
}

/** An edit at a giant container's child made today's way (a paste at its end, or Backspace over three
 *  lines), then the same bytes spliced a few children lower; each timed to the frame after it lands. */
export async function measureContainerEdit(
	page: Page,
	editor: EditorPage,
	row: {
		shape: GiantContainer;
		bytes: number;
		child: number;
		edit: 'paste' | 'removal';
		samples: number;
		mode: PresentationMode;
	}
): Promise<{ loadMs: number; today: LatencyMeasurement; splice: LatencyMeasurement }> {
	await editor.goto(row.mode === 'source' ? '' : `?presentationMode=${row.mode}`);
	const loadMs = await loadFixture(page, editor, generateFixture(row.shape, row.bytes));
	const at = CONTAINER_CHILD[row.shape];
	const leaf = at.leaf(row.child);
	await assertMounted(page, leaf, `${row.shape} child`);
	const lines = at.line(row.child + SPLICE_CHILDREN_BELOW) - at.line(row.child);
	const today: number[] = [];
	const splice: number[] = [];
	for (let i = 0; i < row.samples; i++) {
		if (row.edit === 'paste') {
			await editor.focusBlockAtPath(leaf, Number.MAX_SAFE_INTEGER);
		} else {
			await editor.focusBlockAtPath(leaf, 3);
			for (let k = 0; k < 3; k++) await page.keyboard.press('Shift+ArrowDown');
			await editor.waitForCrossBlock(true);
		}
		await page.evaluate(() => {
			(window as any).__editBefore = (window as any).__test.getSource();
		});
		today.push(
			row.edit === 'paste' ? await timedPaste(page) : await timedBackspace(page, block0LengthInPage)
		);
		splice.push(
			await page.evaluate(
				async ({ editOf, editAt, lines }) => {
					const w = window as any;
					const source: string = w.__test.getSource();
					const edit = new Function(`return (${editOf})`)()(w.__editBefore, source);
					const { next, caret } = new Function(`return (${editAt})`)()(source, edit, lines);
					const start = performance.now();
					// A splice that wrote nothing would time as fast as one that did.
					if (!(await w.__test.spliceSource(next, caret)))
						throw new Error('the byte splice wrote nothing');
					await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
					return performance.now() - start;
				},
				{ editOf: lineEditOf.toString(), editAt: lineEditAt.toString(), lines }
			)
		);
		// Both edits undone, so each sample starts on the bytes the first did: a table's cell clear
		// leaves its rows, and a second clear of them would write nothing.
		await editor.undo();
		await editor.undo();
		await page.waitForFunction(
			(fnSrc) => new Function(`return (${fnSrc})();`)() === (window as any).__editBefore.length,
			docLengthInPage.toString(),
			{ timeout: KEYSTROKE_TIMEOUT_MS, polling: 16 }
		);
	}
	const measured = (samples: number[]): LatencyMeasurement => ({
		loadMs,
		samples,
		p50Ms: percentileMs(samples, 50),
		p95Ms: percentileMs(samples, 95)
	});
	return { loadMs, today: measured(today), splice: measured(splice) };
}

async function timedPaste(page: Page): Promise<number> {
	return page.evaluate(async () => {
		const start = performance.now();
		await (window as any).__test.insertMarkdown('one\ntwo');
		await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
		return performance.now() - start;
	});
}

/** Backspace over the live range, timed in the page from its keydown to the frame after `size`
 *  drops; a removal that took nothing fails the row rather than reading fast. */
async function timedBackspace(page: Page, size: () => number): Promise<number> {
	await page.evaluate(
		({ timeout, sizeSrc }) => {
			const w = window as any;
			const size = new Function(`return (${sizeSrc})`)() as () => number;
			const before = size();
			w.__removal = new Promise<number>((done, fail) => {
				const listen = () => {
					const start = performance.now();
					const poll = () =>
						requestAnimationFrame(() => {
							if (size() < before) requestAnimationFrame(() => done(performance.now() - start));
							else if (performance.now() - start > timeout)
								fail(new Error('the removal wrote nothing'));
							else poll();
						});
					poll();
				};
				window.addEventListener('keydown', listen, { capture: true, once: true });
			});
		},
		{ timeout: KEYSTROKE_TIMEOUT_MS, sizeSrc: size.toString() }
	);
	await page.keyboard.press('Backspace');
	return page.evaluate(() => (window as any).__removal as Promise<number>);
}

// ── A removal over a range across top-level blocks ──────────────────────────

/** Backspace over a range across three paragraphs in the middle of a `many-small-blocks` document,
 *  each timed from its keydown to the frame after two blocks go, then undone. */
export async function measureRangeRemoval(
	page: Page,
	editor: EditorPage,
	bytes: number,
	removals: number
): Promise<LatencyMeasurement> {
	await editor.goto();
	const loadMs = await loadFixture(page, editor, generateFixture('many-small-blocks', bytes));
	const count = await page.evaluate(topLevelCountInPage);
	const first = Math.floor(count / 2);
	const samples: number[] = [];
	for (let i = 0; i < removals; i++) {
		await page.evaluate(
			(path) => (window as any).__test.rects.scrollTo(path, { block: 'center' }),
			[first]
		);
		await editor.waitForRenderFlush();
		for (const block of [first, first + 1, first + 2]) {
			await assertMounted(page, [block], 'range removal block');
		}
		const anchor = { path: [first], offset: (await leafRawLength(page, [first])) >> 1 };
		const focus = { path: [first + 2], offset: (await leafRawLength(page, [first + 2])) >> 1 };
		await editor.focusBlockAtPath(anchor.path, anchor.offset);
		// Placed through the bridge: an arrow key stops at each block's end, never mid-paragraph.
		const held = await page.evaluate(
			async (range) => {
				const t = (window as any).__test;
				return (
					(await t.setSelection(range)) && t.getSelection()?.focus.path[0] === range.focus.path[0]
				);
			},
			{ anchor, focus }
		);
		if (!held) throw new Error(`no range held from block ${first} to block ${first + 2}`);
		await editor.waitForRenderFlush();
		samples.push(await timedBackspace(page, topLevelCountInPage));
		await waitForTopLevelCount(page, count - 2);
		// No read of the document's text from here to the next key: the editor makes it once per
		// content version, and a key handed one already made reads fast.
		await editor.undo();
		await waitForTopLevelCount(page, count);
		await editor.waitForRenderFlush();
	}
	return { loadMs, samples, p50Ms: percentileMs(samples, 50), p95Ms: percentileMs(samples, 95) };
}

// ── A paste ──────────────────────────────────────────────────────────────────

/** Where each shape's pasted block sits: a list item's paragraph, a quote's, a top-level one. */
const PASTE_LEAF: Record<string, (child: number) => number[]> = {
	'giant-single-list': (child) => [0, child, 0],
	'giant-single-blockquote': (child) => [0, child],
	'many-small-blocks': (child) => [child]
};

/** `clip` pasted at a block's end, its middle, or over a range from there into the second block
 *  after it, each timed from the call to its promise and undone. No sample reads the source. */
export async function measurePaste(
	page: Page,
	editor: EditorPage,
	shape: keyof typeof PASTE_LEAF & FixtureShape,
	bytes: number,
	clip: string,
	at: 'end' | 'middle' | 'range',
	pastes: number
): Promise<LatencyMeasurement> {
	await editor.goto();
	const loadMs = await loadFixture(page, editor, generateFixture(shape, bytes));
	const leaf = PASTE_LEAF[shape](6);
	const far = PASTE_LEAF[shape](8);
	const length = await leafRawLength(page, leaf);
	const offset = at === 'end' ? length : length >> 1;
	const focus = { path: far, offset: (await leafRawLength(page, far)) >> 1 };
	const before = await page.evaluate(docLengthInPage);
	const samples: number[] = [];
	// One unmeasured paste first: the first range edit after a load pays for the document's layout.
	for (let i = -1; i < pastes; i++) {
		await editor.focusBlockAtPath(leaf, offset);
		if (at === 'range') {
			const range = { anchor: { path: leaf, offset }, focus };
			const held = await page.evaluate((r) => (window as any).__test.setSelection(r), range);
			if (!held) throw new Error('no range held for the paste');
		}
		await editor.waitForRenderFlush();
		const ms = await page.evaluate(async (text) => {
			const start = performance.now();
			if (!(await (window as any).__test.insertMarkdown(text))) throw new Error('nothing pasted');
			return performance.now() - start;
		}, clip);
		if (i >= 0) samples.push(ms);
		await editor.undo();
		await waitForDocLength(page, before, KEYSTROKE_TIMEOUT_MS);
		await editor.waitForRenderFlush();
	}
	return { loadMs, samples, p50Ms: percentileMs(samples, 50), p95Ms: percentileMs(samples, 95) };
}

/** A peer's one-letter write at the document's middle (inside an item, in a list), timed from the
 *  call to the frame that draws it. A peer's write takes no undo entry, so each sample adds a letter. */
export async function measureRemoteInsert(
	page: Page,
	editor: EditorPage,
	shape: FixtureShape,
	bytes: number,
	inserts: number
): Promise<LatencyMeasurement> {
	await editor.goto();
	const loadMs = await loadFixture(page, editor, generateFixture(shape, bytes));
	const at = await page.evaluate(() => {
		const text: string = (window as any).__test.getSource();
		return text.indexOf(' ', text.length >> 1) + 1;
	});
	const samples: number[] = [];
	// One unmeasured write first: the first after a load pays for the document's layout.
	for (let i = -1; i < inserts; i++) {
		await editor.waitForRenderFlush();
		const ms = await page.evaluate(
			(byte) =>
				new Promise<number>((resolve) => {
					const start = performance.now();
					(window as any).__test.peerWrite(byte, byte, 'x');
					requestAnimationFrame(() => resolve(performance.now() - start));
				}),
			at
		);
		if (i >= 0) samples.push(ms);
	}
	return { loadMs, samples, p50Ms: percentileMs(samples, 50), p95Ms: percentileMs(samples, 95) };
}

// ── Undo beside a peer ──────────────────────────────────────────────────────

/** A letter typed at block 0's end, then `peers` peer letters in the middle, then Ctrl+Z, timed
 *  from its keydown to block 0 losing the letter. With no peer it times the plain undo. */
export async function measureUndoAfterPeers(
	page: Page,
	editor: EditorPage,
	bytes: number,
	undos: number,
	peers: number
): Promise<LatencyMeasurement> {
	await editor.goto();
	const loadMs = await loadFixture(page, editor, generateFixture('many-small-blocks', bytes));
	const at = await middleSpace(page);
	await editor.focusBlockEnd(0);
	const samples: number[] = [];
	for (let i = -1; i < undos; i++) {
		const base0 = await block0Length(page);
		await editor.typeSlowly('x');
		await waitForBlock0Len(page, base0 + 1, KEYSTROKE_TIMEOUT_MS);
		await page.evaluate(
			([byte, count]) => {
				for (let k = 0; k < count; k++) (window as any).__test.peerWrite(byte, byte, 'p');
			},
			[at, peers]
		);
		await editor.waitForRenderFlush();
		const start = performance.now();
		await editor.undo();
		await page.waitForFunction(
			(max) => {
				const c = (window as any).__test.getDocument().children[0];
				return c.leadingTrivia.length + c.raw.length <= max;
			},
			base0,
			{ timeout: KEYSTROKE_TIMEOUT_MS, polling: 16 }
		);
		// The first pays for the first peer write's seal and the layout after a load.
		if (i >= 0) samples.push(performance.now() - start);
		await editor.waitForRenderFlush();
	}
	return { loadMs, samples, p50Ms: percentileMs(samples, 50), p95Ms: percentileMs(samples, 95) };
}

/** A letter typed at block 0's end right after a peer's letter lands in the middle, timed from its
 *  keydown to block 0 growing. */
export async function measureKeyAfterPeer(
	page: Page,
	editor: EditorPage,
	bytes: number,
	keystrokes: number
): Promise<LatencyMeasurement> {
	await editor.goto();
	const loadMs = await loadFixture(page, editor, generateFixture('many-small-blocks', bytes));
	const at = await middleSpace(page);
	await editor.focusBlockEnd(0);
	const samples: number[] = [];
	for (let i = -1; i < keystrokes; i++) {
		await page.evaluate((byte) => (window as any).__test.peerWrite(byte, byte, 'p'), at);
		await editor.waitForRenderFlush();
		const base0 = await block0Length(page);
		const start = performance.now();
		await editor.typeSlowly('x');
		await waitForBlock0Len(page, base0 + 1, KEYSTROKE_TIMEOUT_MS);
		if (i >= 0) samples.push(performance.now() - start);
	}
	return { loadMs, samples, p50Ms: percentileMs(samples, 50), p95Ms: percentileMs(samples, 95) };
}

/** A byte past the first space after the document's middle, where the peer rows write. */
export const middleSpace = (page: Page): Promise<number> =>
	page.evaluate(() => {
		const text: string = (window as any).__test.getSource();
		return text.indexOf(' ', text.length >> 1) + 1;
	});

// ── The first range edit after a write inside a giant container ─────────────

/** A shape whose first copy after a write is timed: a giant container, or top-level paragraphs. */
export type FirstCopyShape = GiantContainer | 'many-small-blocks';

/** The text block `child` names: a container's child, or a top-level paragraph. */
const copyLeaf = (shape: FirstCopyShape) =>
	shape === 'many-small-blocks' ? (child: number) => [child] : CONTAINER_CHILD[shape].leaf;

/** Holds a range from the middle of child 3 to the middle of child 4 of the shape. */
async function holdChildren(page: Page, editor: EditorPage, shape: FirstCopyShape): Promise<void> {
	const at = { leaf: copyLeaf(shape) };
	const middle = async (path: number[]) => ({
		path,
		offset: (await leafRawLength(page, path)) >> 1
	});
	const anchor = await middle(at.leaf(3));
	const focus = await middle(at.leaf(4));
	await editor.focusBlockAtPath(anchor.path, anchor.offset);
	const held = await page.evaluate(
		async (range) => {
			const t = (window as any).__test;
			const got = (await t.setSelection(range)) && t.getSelection()?.focus.path;
			return !!got && got.join() === range.focus.path.join();
		},
		{ anchor, focus }
	);
	if (!held) throw new Error(`no range held across children 3 and 4 of a ${shape}`);
	await editor.waitForRenderFlush();
}

/** A copy across two children of the shape right after a write (a letter typed in the first and
 *  taken back), and the same copy made again. */
export async function measureFirstCopy(
	page: Page,
	editor: EditorPage,
	shape: FirstCopyShape,
	bytes: number,
	copies: number
): Promise<{ loadMs: number; first: LatencyMeasurement; again: LatencyMeasurement }> {
	await editor.goto();
	const loadMs = await loadFixture(page, editor, generateFixture(shape, bytes));
	const at = { leaf: copyLeaf(shape) };
	await assertMounted(page, at.leaf(4), `${shape} child`);
	const first: number[] = [];
	const again: number[] = [];
	for (let i = 0; i < copies; i++) {
		const base0 = await block0Length(page);
		await editor.focusBlockAtPath(at.leaf(0), Number.MAX_SAFE_INTEGER);
		await editor.typeSlowly('x');
		await waitForBlock0Len(page, base0 + 1, KEYSTROKE_TIMEOUT_MS);
		await page.keyboard.press('Backspace');
		await waitForBlock0Back(page, base0);
		await holdChildren(page, editor, shape);
		first.push(await timedCopy(page));
		again.push(await timedCopy(page));
	}
	const measured = (samples: number[]): LatencyMeasurement => ({
		loadMs,
		samples,
		p50Ms: percentileMs(samples, 50),
		p95Ms: percentileMs(samples, 95)
	});
	return { loadMs, first: measured(first), again: measured(again) };
}

/** One copy of the range the editor holds, timed around the command, which writes before it returns. */
function timedCopy(page: Page): Promise<number> {
	return page.evaluate(() => {
		let written = '';
		const read = (e: ClipboardEvent) => (written = e.clipboardData?.getData('text/plain') ?? '');
		window.addEventListener('copy', read, { once: true });
		const start = performance.now();
		document.execCommand('copy');
		const ms = performance.now() - start;
		// A copy that wrote nothing would time as fast as one that did.
		if (written === '') throw new Error('the copy wrote nothing');
		return ms;
	});
}

/** Backspace over a range across children 3 and 4 of a giant container, each right after the
 *  undo of the last, timed from its keydown to the frame after the container shrinks. */
export async function measureContainerRangeRemoval(
	page: Page,
	editor: EditorPage,
	shape: GiantContainer,
	bytes: number,
	removals: number
): Promise<LatencyMeasurement> {
	await editor.goto();
	const loadMs = await loadFixture(page, editor, generateFixture(shape, bytes));
	await assertMounted(page, CONTAINER_CHILD[shape].leaf(4), `${shape} child`);
	const base0 = await block0Length(page);
	const samples: number[] = [];
	for (let i = 0; i < removals; i++) {
		await holdChildren(page, editor, shape);
		samples.push(await timedBackspace(page, block0LengthInPage));
		await editor.undo();
		await waitForBlock0Back(page, base0);
		await editor.waitForRenderFlush();
	}
	return { loadMs, samples, p50Ms: percentileMs(samples, 50), p95Ms: percentileMs(samples, 95) };
}

/** Waits until block 0 is `length` long again. */
async function waitForBlock0Back(page: Page, length: number): Promise<void> {
	await page.waitForFunction(
		({ fnSrc, length }) => (new Function(`return (${fnSrc})();`)() as number) === length,
		{ fnSrc: block0LengthInPage.toString(), length },
		{ timeout: KEYSTROKE_TIMEOUT_MS, polling: 16 }
	);
}
