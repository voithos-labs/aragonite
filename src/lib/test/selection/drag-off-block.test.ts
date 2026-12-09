// @vitest-environment jsdom
// A drag whose pointer leaves every block: one move per frame keeps only the latest position, so
// a burst ending in the margin is the whole frame's move.
// Miss-analysis: no test drove a move off every block, and Chromium e2e paces one move per frame.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installDragListener } from '#lib/selection/drag-pointer.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import { parse } from '#lib/core/parser.js';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { unmountedRangeInput } from '#lib/test/harness/held-range-input.js';

const SOURCE = 'first\n\nsecond\n\nthird\n';
// Ten pixels of gap between the boxes, the shape a y belonging to no band needs.
const BOXES = [
	{ left: 0, right: 100, top: 0, bottom: 20 },
	{ left: 0, right: 100, top: 30, bottom: 50 },
	{ left: 0, right: 100, top: 60, bottom: 80 }
];
// The focus below the anchor snaps to its block's end, so each case's offset is that block's length.
const END_OF = { second: 6, third: 5 };

describe('a drag that ends off every block', () => {
	let editorRoot: HTMLElement;
	let selection: ReturnType<typeof createSelectionState>;
	let frame: { run(): void };
	const origFromPoint = document.elementFromPoint;
	const origRaf = globalThis.requestAnimationFrame;
	const origCancel = globalThis.cancelAnimationFrame;

	beforeEach(() => {
		editorRoot = document.createElement('div');
		document.body.appendChild(editorRoot);
		BOXES.forEach((box, index) => {
			const block = document.createElement('div');
			block.setAttribute('data-block-path', JSON.stringify([index]));
			block.getBoundingClientRect = () => box as DOMRect;
			editorRoot.appendChild(block);
		});
		document.elementFromPoint = ((x: number, y: number) => {
			const index = BOXES.findIndex(
				(b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom
			);
			return index === -1 ? null : editorRoot.children[index];
		}) as typeof document.elementFromPoint;

		const doc = parse(SOURCE);
		selection = createSelectionState({ getDoc: () => doc });
		frame = stubFrame();
		installDragListener(
			{
				caretWriter: testCaretWriter,
				editorRoot,
				touch: 'browser',
				// Far larger than every point below, so no edge band starts the autoscroll loop and
				// the stubbed frame stays the drag's own.
				scrollContainer: wideScrollport(),
				selection,
				heldRangeInput: unmountedRangeInput,
				getBlockElByPath: () => null
			},
			{ path: [0], offset: 0 },
			pointerDown()
		);
	});

	afterEach(() => {
		document.elementFromPoint = origFromPoint;
		globalThis.requestAnimationFrame = origRaf;
		globalThis.cancelAnimationFrame = origCancel;
		editorRoot.remove();
	});

	it('opens the range from a burst whose last sample is in the margin below', () => {
		move(10, 40);
		move(10, 70);
		move(10, 120);
		frame.run();

		expect(selection.ownsRange).toBe(true);
		expect(selection.focus).toEqual({ path: [2], offset: END_OF.third });
	});

	// One move gets the same answer: the burst is what real input coalesces into, not what the
	// clamp is for. A drag autoscrolling in the margin sends nothing but off-block moves.
	it('opens the range from a single move into the margin below', () => {
		move(10, 120);
		frame.run();

		expect(selection.ownsRange).toBe(true);
		expect(selection.focus).toEqual({ path: [2], offset: END_OF.third });
	});

	// x off the side, y inside a band: the nearest block is the one the pointer is beside.
	it('extends to the block beside a point in the gutter', () => {
		move(-40, 40);
		frame.run();

		expect(selection.focus).toEqual({ path: [1], offset: END_OF.second });
	});

	// A y between two blocks belongs to the nearer one, and which one that is decides whether the
	// gesture crosses a boundary at all: the same 6px of travel opens a range or opens nothing.
	it('crosses into the next block from a gap nearer to it', () => {
		move(10, 28);
		frame.run();

		expect(selection.focus).toEqual({ path: [1], offset: END_OF.second });
	});

	it('stays collapsed in a gap still nearer the anchor block', () => {
		move(10, 22);
		frame.run();

		expect(selection.ownsRange).toBe(false);
		expect(selection.focus).toBeNull();
	});

	// Clamping means an off-block point can resolve to the anchor block, which is the collapse
	// branch: the overlay stops painting a range the pointer has left.
	it('collapses when the off-block point clamps back to the anchor block', () => {
		move(10, 70);
		frame.run();
		expect(selection.ownsRange).toBe(true);

		move(-40, 10);
		frame.run();

		expect(selection.ownsRange).toBe(false);
	});
});

// ── Helpers ──────────────────────────────────────────────────────────────────

function move(clientX: number, clientY: number): void {
	document.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY }));
}

function pointerDown(): PointerEvent {
	return new MouseEvent('pointerdown', { clientX: 10, clientY: 10 }) as unknown as PointerEvent;
}

function wideScrollport(): HTMLElement {
	const el = document.createElement('div');
	el.getBoundingClientRect = () =>
		({ left: -1000, top: -1000, right: 2000, bottom: 2000 }) as DOMRect;
	return el;
}

/** One pending callback at a time, mirroring the session's single pending frame. */
function stubFrame(): { run(): void } {
	let armed: FrameRequestCallback | null = null;
	globalThis.requestAnimationFrame = ((fn: FrameRequestCallback) => {
		armed = fn;
		return 1;
	}) as typeof requestAnimationFrame;
	globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;
	return {
		run() {
			const fn = armed;
			armed = null;
			fn?.(0);
		}
	};
}
