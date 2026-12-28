/**
 * Places the caret from a viewport point, for a click in the editor's dead space (the padding
 * beside a block, the area below the last one) and the public `placeCaretAtPoint` alike. A point
 * between two blocks may become a gap caret; otherwise it clamps into the nearest mounted block
 * and descends to the child level with it. Only mounted blocks are measured.
 */

import { CURSOR_END, type BlockComponent } from '../block-component';
import { holdsOwnText, type BlockHit } from './block-hit-test';
import type { CaretTarget } from '../schema/block-kind-descriptor';
import {
	hitAtDocumentPoint,
	lastMountedTopLevel,
	measureBlocks,
	nearestBlockOf,
	UNMOUNTED_TAIL,
	type MeasuredBlock,
	type NearestBlock,
	type ProbedHit
} from './nearest-block';
import { placeGapCaret } from './place-caret';
import { rangeHolder } from './held-selection';
import { canGapStop, type GapStopScope } from './gap-caret';
import { caretOffsetAtPoint, caretPositionInElement, elementAtPoint } from '../browser/point';
import { softWrapAt } from '../browser/visual-lines';
import type { CaretPosition, SelectionEndpoint } from './primitives';
import type { LandingOutcome } from './caret-landing';
import { docPathFrom } from '../core/coordinate-spaces';

// ── Public API ─────────────────────────────────────────────────────────────

export interface DeadSpaceCaretDeps {
	getBlockComponent(path: number[]): BlockComponent | null;
	/** The pointerdown reset for a plain click: a dead-space click must end a live cross-block
	 *  range exactly as a click on a block does. */
	resetSelectionForClick(): void;
	/** What a gap caret needs; a point between two root-level blocks lands there. */
	gapScope: GapStopScope;
	/** The document's own last top-level index, from the CST. The last mounted band is the
	 *  document's last block only while nothing is windowed out below it. */
	lastBlockIndex(): number;
	/** The caret landing's `land`: mounts the block and puts the caret there as an arrival. */
	land(pos: CaretPosition): Promise<LandingOutcome>;
}

export interface DeadSpaceCaret {
	/** `root` is the element the installing effect captured, not a live binding. */
	notePress(root: HTMLElement, event: MouseEvent): void;
	/** Returns whether the click was handled; false leaves the click to its usual handlers. */
	handleClick(root: HTMLElement, event: MouseEvent): boolean;
	/** The placement without the click checks, shared with the public `placeCaretAtPoint` so the
	 *  two never resolve a point differently; a point below an unmounted tail lands on mount. */
	placeAtPoint(root: HTMLElement, x: number, y: number): boolean;
	/** {@link placeAtPoint} read now and placed when the returned call runs, for a gesture that
	 *  places later than its press; null where the point places nothing. */
	planAtPoint(root: HTMLElement, x: number, y: number): (() => void) | null;
	/** Where {@link placeAtPoint} would put the caret, placing nothing: the start of the block
	 *  below a gap; null where it places nothing, or only once an unmounted tail mounts. */
	positionAt(root: HTMLElement, x: number, y: number): CaretTarget | null;
	/** A drop at the point: the caret {@link positionAt} names, where its drop caret is drawn, and
	 *  the call that puts it there, without a click's snap into a widget's source. */
	dropAt(root: HTMLElement, x: number, y: number): DropPoint | null;
	/** Whether a click target is the editor's dead space (the root, or a block list inside it). */
	isDeadSpaceTarget(root: HTMLElement, target: EventTarget | null): boolean;
	/** Where a click at the point would land, as a drag anchor: a text offset, or the whole block
	 *  (a table, an equation) so the range takes all of it whichever way the drag goes. */
	anchorAtPoint(root: HTMLElement, x: number, y: number): SelectionEndpoint | null;
	/** The block nearest a press, the point clamped into its box: what a click run on the margin
	 *  or on a block's own box selects in. */
	blockNearPress(root: HTMLElement, x: number, y: number): NearestBlock | null;
}

/** Where a drop lands, read once for its drop caret and its landing. */
export interface DropPoint {
	target: CaretTarget;
	place(): void;
}

export function createDeadSpaceCaret(deps: DeadSpaceCaretDeps): DeadSpaceCaret {
	// Read at pointerdown, before anything can redraw what the press was on: `click` alone cannot
	// tell a dead-space click from a drag that started on a block and released in the margin.
	let pressPlan: (() => void) | null = null;

	/** A click below the document when its tail is not mounted: land at the real last block's end,
	 *  then place the point below it as a click on the mounted tail, so both answer alike. */
	async function landAtDocumentEnd(root: HTMLElement, x: number): Promise<void> {
		const index = deps.lastBlockIndex();
		if (index < 0) return;
		deps.resetSelectionForClick();
		if ((await deps.land({ path: docPathFrom([index]), offset: CURSOR_END })) !== 'placed') return;
		const blocks = measureBlocks(root);
		if (lastMountedTopLevel(blocks) !== index) return;
		placeAtPoint(root, x, blocks.reduce((low, b) => Math.max(low, b.rect.bottom), 0) + 1);
	}

	function placeAtPoint(root: HTMLElement, x: number, y: number): boolean {
		const place = planAtPoint(root, x, y);
		place?.();
		return place !== null;
	}

	/** What a click at the point lands on, read and nothing placed: a root-level gap, the
	 *  unmounted tail, or a block and the caret target in it. */
	function targetAt(root: HTMLElement, x: number, y: number): PointTarget | null {
		// One measuring pass, so the gap check and the nearest-block clamp read the same boxes.
		const blocks = measureBlocks(root);
		const boundary = rootBoundaryOutsideBands(blocks, y);
		if (boundary !== null && canGapStop(deps.gapScope, [], boundary)) return { gap: boundary };
		const near = hitAtDocumentPoint(root, blocks, x, y, deps.lastBlockIndex());
		if (near === UNMOUNTED_TAIL) return { tail: true };
		if (!near) return null;
		const { hit, x: probeX, y: probeY } = near;
		// A block with no text line (an equation, a table, source shown only while editing) takes
		// only a click on its content; a click beside it focuses nothing, so the edit blurs.
		const transient = hit.charSurface?.classList.contains('md-source-surface') ?? false;
		if ((!hit.charSurface || transient) && !pressedOnBlockContent(root, x, y)) return null;
		const landing = landingFor(hit, probeX, probeY);
		if (!landing) return null;
		const component = deps.getBlockComponent(hit.path);
		if (!component?.focusable) return null;
		// A caret target inside a grid needs `focusByPath`; declining a block that lacks it keeps
		// the selection intact.
		if (landing.path.length > 0 && !component.focusByPath) return null;
		const wrappedLine = landing.path.length === 0 ? lineWrappingAt(hit, probeX, probeY) : null;
		return { path: hit.path, landing, component, probeX, probeY, wrappedLine };
	}

	// Every read happens before the returned call places anything: placing a caret can close a
	// shown source, which redraws the line the point was read against.
	function planAtPoint(root: HTMLElement, x: number, y: number): (() => void) | null {
		const target = targetAt(root, x, y);
		if (!target) return null;
		if ('tail' in target) return () => void landAtDocumentEnd(root, x);
		const place = placing(target);
		if ('gap' in target) return place;
		const { path, landing, component, probeX, probeY } = target;
		const leaf =
			landing.path.length === 0 ? component : deps.getBlockComponent([...path, ...landing.path]);
		// The block's own snap answers the clamped point as a click there, so a caret beside a
		// non-editable widget is painted rather than showing nothing.
		const snap = leaf?.readSnapAtPoint?.(probeX, probeY);
		return () => {
			place();
			snap?.();
		};
	}

	/** The caret at `target`, put down when the returned call runs. */
	function placing(target: Exclude<PointTarget, { tail: true }>): () => void {
		if ('gap' in target) {
			return () => {
				// The reset runs first, as for a block below: it clears the gap caret, so nothing may
				// run between it and `placeGapCaret`, which also ends a live range (G2.12).
				deps.resetSelectionForClick();
				placeGapCaret(deps.gapScope.selection, deps.gapScope.caretWriter, {
					parentPath: [],
					index: target.gap
				});
			};
		}
		const { landing, component, wrappedLine } = target;
		return () => {
			// The reset waits for a known caret target, so a declined point ends no range here; a
			// click's press ends one wherever a block is near (`editor-root/gestures.ts`).
			deps.resetSelectionForClick();
			// Both calls end a live range (`selection/place-caret.ts`); `focusByPath` reaches the
			// leaf's own `focus`.
			if (landing.path.length === 0) {
				component.focus(landing.offset);
				if (wrappedLine) showAtLineEnd(component, wrappedLine, landing.offset);
			} else component.focusByPath!(landing.path, landing.offset);
		};
	}

	function showAtLineEnd(component: BlockComponent, surface: HTMLElement, offset: number): void {
		const writer = deps.gapScope.caretWriter;
		writer.placeCaretAtRaw(surface, offset - 1, { clamp: 'reachable' });
		writer.moveCaretToLineEdge('end');
		if (component.getCursorOffset() !== offset) {
			writer.placeCaretAtRaw(surface, offset, { clamp: 'reachable' });
		}
	}

	function dropAt(root: HTMLElement, x: number, y: number): DropPoint | null {
		const target = targetAt(root, x, y);
		if (!target || 'tail' in target) return null;
		const at =
			'gap' in target
				? { path: [target.gap], offset: 0 }
				: { path: [...target.path, ...target.landing.path], offset: target.landing.offset };
		return { target: at, place: placing(target) };
	}

	const positionAt = (root: HTMLElement, x: number, y: number) =>
		dropAt(root, x, y)?.target ?? null;

	/** The nearest block's hit for a press; a point below an unmounted tail names none. */
	function pressHit(root: HTMLElement, x: number, y: number): ProbedHit | null {
		const near = hitAtDocumentPoint(root, measureBlocks(root), x, y, deps.lastBlockIndex());
		return near === UNMOUNTED_TAIL ? null : near;
	}

	function anchorAtPoint(root: HTMLElement, x: number, y: number): SelectionEndpoint | null {
		const near = pressHit(root, x, y);
		if (!near) return null;
		const { hit, x: probeX, y: probeY } = near;
		// No text to measure against: an offset would put a range end at the block's start and
		// leave the block out, and a cell would turn the drag into a caret placement.
		if (!hit.charSurface) return { path: hit.path.slice(), wholeBlock: true };
		const landing = landingFor(hit, probeX, probeY);
		if (!landing) return null;
		if (landing.path.length > 0) return { path: hit.path.slice(), wholeBlock: true };
		return { path: hit.path.slice(), offset: landing.offset };
	}

	function blockNearPress(root: HTMLElement, x: number, y: number): NearestBlock | null {
		const near = pressHit(root, x, y);
		return near && nearestBlockOf(near);
	}

	return {
		isDeadSpaceTarget: isDeadSpace,
		anchorAtPoint,
		blockNearPress,
		notePress(root, event) {
			const plain =
				isDeadSpace(root, event.target) &&
				event.button === 0 &&
				// Shift belongs to selection extension, the modifiers to platform commands.
				!(event.shiftKey || event.ctrlKey || event.metaKey || event.altKey);
			pressPlan = plain ? planAtPoint(root, event.clientX, event.clientY) : null;
		},

		handleClick(root, event) {
			const place = pressPlan;
			pressPlan = null;
			if (!place || !isDeadSpace(root, event.target)) return false;
			// A drag that ended in the margin leaves the browser's range the user just selected; one
			// the editor holds is ended below instead.
			if (rangeHolder(deps.gapScope.selection) === 'browser') return false;
			place();
			return true;
		},

		placeAtPoint,
		planAtPoint,
		positionAt,
		dropAt
	};
}

// ── Internal ───────────────────────────────────────────────────────────────

type PointTarget =
	| { gap: number }
	| { tail: true }
	| {
			path: number[];
			landing: CaretTarget;
			component: BlockComponent;
			probeX: number;
			probeY: number;
			wrappedLine: HTMLElement | null;
	  };

/** The root-level gap a `y` outside every block's box names. Below the last block is excluded:
 *  that click means end of document, and the last mounted block may not be the last block. */
function rootBoundaryOutsideBands(blocks: MeasuredBlock[], y: number): number | null {
	const bands = blocks.flatMap((b) =>
		b.path?.length === 1 ? [{ index: b.path[0], top: b.rect.top, bottom: b.rect.bottom }] : []
	);
	if (bands.length === 0) return null;
	// Only when the document's first block is mounted: above a windowed-out head, the blocks
	// under the point are not the ones the gap would name.
	if (y < bands[0].top) return bands[0].index === 0 ? 0 : null;
	for (let i = 1; i < bands.length; i++) {
		const above = bands[i - 1];
		const below = bands[i];
		if (above.index + 1 === below.index && y > above.bottom && y < below.top) return below.index;
	}
	return null;
}

/** The root and any block list inside it: a host that pads `.block-list` moves the side gutter
 *  onto the list, which then reports itself as the click target. */
function isDeadSpace(root: HTMLElement, target: EventTarget | null): boolean {
	if (target === root) return true;
	return target instanceof Element && target.classList.contains('block-list');
}

/** Whether the original point (not the clamped one) sits inside some block's content: on a
 *  descendant of a block host, not on the host's own box or the dead space around it. */
function pressedOnBlockContent(root: HTMLElement, x: number, y: number): boolean {
	const direct = elementAtPoint(root.ownerDocument, x, y);
	if (!(direct instanceof Element) || isDeadSpace(root, direct)) return false;
	const host = direct.closest('[data-block-path]');
	return host !== null && host !== direct;
}

function lineWrappingAt(hit: BlockHit, x: number, y: number): HTMLElement | null {
	const surface = hit.charSurface;
	const at = surface && caretPositionInElement(surface, x, y);
	if (!surface || !at) return null;
	const wrap = softWrapAt({ startContainer: at.node, startOffset: at.offset }, surface);
	return wrap && y < (wrap.before.bottom + wrap.after.top) / 2 ? surface : null;
}

/** Where the caret goes for a hit: an inner child path (empty for a text block) and the offset
 *  within that leaf; null declines the click. */
function landingFor(hit: BlockHit, probeX: number, probeY: number): CaretTarget | null {
	if (hit.caretTargetAtPoint) return hit.caretTargetAtPoint(probeX, probeY);
	// A kind with only the drag hook addresses cells and names no caret target.
	if (hit.foreignDragHitTest) return null;
	// A leaf with no text (a rule, a rendered equation) reaches here only when clicked on its
	// own box: the block itself is the target, and its `focus` ignores the offset.
	if (!hit.charSurface) return { path: [], offset: 0 };
	// A container that kept the point has only its children's text, none of it level with it.
	if (!holdsOwnText(hit)) return null;
	// A block whose box pads its own text (a code block) lands a point in that padding on the
	// nearest line.
	const offset = caretOffsetAtPoint(hit.charSurface, probeX, probeY);
	return offset === null ? null : { path: [], offset };
}
