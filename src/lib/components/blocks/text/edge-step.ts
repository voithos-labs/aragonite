/**
 * A code chip's border is an arrow stop of its own (live-mode.md § 4.2): at the chip's edge a plain
 * arrow first moves which side of the border the caret means, and only the next press moves the
 * caret. A click and an arrival by ArrowLeft or the line-end key name a side too. A mark's edge
 * has no stop: the next letter takes the format of the character before the caret.
 */

import type { CaretWriter } from '../../../browser/caret-writer';
import type { StickyColumnDirection } from '../../../block-component';
import type { NodeView } from '../../../core/node-views';
import type { InlineNode } from '../../../core/nodes';
import { rendered } from '../../../rendered';
import type { CaretMemory } from '../../../caret/caret-memory';
import { edgeArrival, edgeStepDirection, type EdgeArrival } from '../../../caret/edge-affinity';
import { hidingScreenOf } from '../../../browser/painted';
import { lineEdgeOffset, type LineRead } from '../../../browser/visual-lines';
import { wrapRulesIn, wrapsIn } from '../../../schema/inline-construct-policy';
import type { Reading } from '../../../schema/reading';
import type { StoredAs } from '../../../schema/stored-as';
import type { WrapEdge } from '../../../schema/wrap-rules';
import type { TextWrite } from '../editable/surface-write';
import type { ClickSide } from './click-side';
import { hiddenEdges, type HiddenEdges } from './edge-seat';

export interface EdgeStepDeps {
	getEl: () => HTMLElement | null;
	getNode: () => NodeView;
	getInlines: () => readonly InlineNode[];
	/** The collapsed caret's raw offset, or null for a range or no caret. */
	getCaret: () => number | null;
	/** Reading mode takes no bytes, so which side a byte would land on means nothing there. */
	isReading: () => boolean;
	/** The reading `getInlines` was read with, so a reference link reads as one. */
	reading: Reading;
	caretMemory: Pick<
		CaretMemory,
		'side' | 'sideAtKey' | 'pin' | 'pinOnArrival' | 'noteOutside' | 'arrivedByKey'
	>;
	/** The line read the line-end key lands by, the same one `caret/caret-motion.ts` lands it by. */
	caretWriter: LineRead & Pick<CaretWriter, 'placeCaretAtRaw'>;
	storedAs: () => StoredAs;
	writeText(write: TextWrite): unknown;
}

type ColumnLanding = (x: number, from: StickyColumnDirection) => void;

export interface EdgeStep {
	/** The `stepEdge` a surface hands its shared keydown. */
	step(e: KeyboardEvent): boolean;
	/** Whether a marker run the screen hides touches `caret`, where a typed closer moves only the
	 *  side the caret means. */
	hiddenRunAt(caret: number): boolean;
	/** A click where the caret now stands meant this side of the edge there. */
	pinClickSide(side: NonNullable<ClickSide>): void;
	/** The caret came into the block at `offset`, past any content for the text's end. An edge with two
	 *  stops ending there means the far one, where a key brought it; a wrap's does however it came. */
	cameIn(offset: number): void;
	/** `land`, which puts the caret down by its column, and what that means at an edge. */
	byColumn(land: ColumnLanding): ColumnLanding;
	/** The keys and the look at the edges of the block's wraps, undefined with none in it. */
	wraps(): WrapEdge | undefined;
}

export function createEdgeStep(deps: EdgeStepDeps): EdgeStep {
	const { caretMemory } = deps;
	const wraps = () => wrapRulesIn(deps.getInlines)?.edge({ ...deps, edges: edgesNow });
	const textEnd = () => deps.getInlines().at(-1)?.end ?? 0;

	function cameIn(offset: number): void {
		const end = textEnd();
		const at = Math.min(offset, end);
		const wrapEnds = wrapsIn(deps.getInlines).some((each) => each.end === at);
		if (!wrapEnds && (at !== end || !caretMemory.arrivedByKey())) return;
		const edges = edgesNow();
		// An empty wrap means what a click past the line's end does: outside, unless it's alone there.
		const stop = edges?.clickStop(at, 'fresh') ?? (edges?.stopsAt(at)?.includes(at) ? at : null);
		if (stop !== null) caretMemory.pin(stop);
	}

	/** The block's hidden runs where its screen hides markers at the caret: elsewhere every
	 *  delimiter is a byte on screen, which the arrow and a typed closer already step over. */
	function edgesNow(): HiddenEdges | null {
		const screen = deps.isReading() ? null : hidingScreenOf(deps.getEl());
		return screen && hiddenEdges(deps.getInlines(), deps.getNode().raw, screen, deps.reading);
	}

	/** Where `arrival`'s key will land the caret, in raw offsets. */
	function landing({ to, from }: EdgeArrival, caret: number): number | null {
		const { raw } = deps.getNode();
		if (to === 'line') {
			const el = deps.getEl();
			return el && lineEdgeOffset(el, caret, from === 'right' ? 'end' : 'start', deps.caretWriter);
		}
		if (from === 'left') return caret + ((raw.codePointAt(caret) ?? 0) > 0xffff ? 2 : 1);
		if (caret === 0) return null;
		const low = raw.charCodeAt(caret - 1);
		return caret - (low >= 0xdc00 && low <= 0xdfff ? 2 : 1);
	}

	function step(e: KeyboardEvent): boolean {
		// A key can change the side and leave the caret, which no selection event says.
		if (wrapsIn(deps.getInlines).length > 0) void rendered().then(() => wraps()?.show());
		const caret = deps.getCaret();
		const direction = edgeStepDirection(e);
		// Only an arrow or a line-edge key asks the edge anything, so a typed key reads no runs.
		const arrival = edgeArrival(e);
		const edges = caret !== null && arrival ? edgesNow() : null;
		// After the runs, so a block with no hidden markers never reads where End lands.
		const at = edges && caret !== null ? landing(arrival!, caret) : null;
		if (direction !== null && edges && caret !== null) {
			const target = edges.edgeStep(caret, caretMemory.side(), direction);
			if (target !== null) {
				caretMemory.pin(target);
				return true;
			}
		}
		// An arrival means the stop on the side it comes from, decided here so no paint shows another.
		// From the left at a lone edge that is what the character before the caret already says.
		const stops = edges && at !== null ? edges.stopsAt(at) : null;
		const lone = stops !== null && stops.length === 2;
		const stop = arrival?.from === 'right' ? stops?.at(-1) : lone ? null : stops?.[0];
		caretMemory.pinOnArrival(e, stop ?? null);
		return false;
	}

	return {
		step,
		hiddenRunAt: (caret) => (edgesNow()?.seatOffsets(caret).length ?? 0) > 0,
		pinClickSide: (side) => {
			if (typeof side === 'object') {
				const el = deps.isReading() ? null : deps.getEl();
				const at = wrapsIn(deps.getInlines)[side.emptyWrap]?.content.start;
				if (!el || at === undefined) return;
				deps.caretWriter.placeCaretAtRaw(el, at, { clamp: 'reachable' });
				side = 'inside';
			}
			const caret = deps.getCaret();
			const stop = caret === null ? null : (edgesNow()?.clickStop(caret, side) ?? null);
			if (stop !== null) caretMemory.pin(stop);
			else if (side === 'fresh') caretMemory.noteOutside();
			wraps()?.show();
		},
		cameIn,
		byColumn: (land) => (x, from) => {
			land(x, from);
			const caret = deps.getCaret();
			const stops = caret === null ? null : edgesNow()?.stopsAt(caret);
			if (stops?.at(-1) === textEnd()) cameIn(textEnd());
		},
		wraps
	};
}
