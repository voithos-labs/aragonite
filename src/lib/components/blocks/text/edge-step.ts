/**
 * A code chip's border is an arrow stop of its own (live-mode.md § 4.2): at the chip's edge a plain
 * arrow first moves which side of the border the caret means, and only the next press moves the
 * caret. A click and an arrival by ArrowLeft or the line-end key name a side too. A mark's edge
 * has no stop: the next letter takes the format of the character before the caret.
 */

import type { InlineNode } from '../../../core/nodes';
import type { CaretMemory } from '../../../caret/caret-memory';
import { edgeArrival, edgeStepDirection, type EdgeArrival } from '../../../caret/edge-affinity';
import { hidingScreenOf } from '../../../browser/painted';
import { lineEdgeOffset, type LineRead } from '../../../browser/visual-lines';
import type { Reading } from '../../../schema/reading';
import type { ClickSide } from './click-side';
import { hiddenEdges, type HiddenEdges } from './edge-seat';

export interface EdgeStepDeps {
	getEl: () => HTMLElement | null;
	/** The block's own bytes, in the coordinates the caret counts in. */
	getRaw: () => string;
	getInlines: () => readonly InlineNode[];
	/** The collapsed caret's raw offset, or null for a range or no caret. */
	getCaret: () => number | null;
	/** Reading mode takes no bytes, so which side a byte would land on means nothing there. */
	isReading: () => boolean;
	/** The reading `getInlines` was read with, so a reference link reads as one. */
	reading: Reading;
	caretMemory: Pick<CaretMemory, 'side' | 'pin' | 'pinOnArrival' | 'noteOutside'>;
	/** The line read the line-end key lands by, the same one `caret/caret-motion.ts` lands it by. */
	caretWriter: LineRead;
	/** The caret's stop moved with the caret where it was, which no selection event says. */
	stopMoved?(): void;
}

export interface EdgeStep {
	/** The `stepEdge` a surface hands its shared keydown. */
	step(e: KeyboardEvent): boolean;
	/** Whether a marker run the screen hides touches `caret`, where a typed closer moves only the
	 *  side the caret means. */
	hiddenRunAt(caret: number): boolean;
	/** A click where the caret now stands meant this side of the edge there. */
	pinClickSide(side: NonNullable<ClickSide>): void;
}

export function createEdgeStep(deps: EdgeStepDeps): EdgeStep {
	/** The block's hidden runs where its screen hides markers at the caret: elsewhere every
	 *  delimiter is a byte on screen, which the arrow and a typed closer already step over. */
	function edgesNow(): HiddenEdges | null {
		const screen = deps.isReading() ? null : hidingScreenOf(deps.getEl());
		return screen && hiddenEdges(deps.getInlines(), deps.getRaw(), screen, deps.reading);
	}

	/** Where `arrival`'s key will land the caret, in raw offsets. */
	function landing({ to, from }: EdgeArrival, caret: number): number | null {
		const raw = deps.getRaw();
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
		const caret = deps.getCaret();
		const direction = edgeStepDirection(e);
		// Only an arrow or a line-edge key asks the edge anything, so a typed key reads no runs.
		const arrival = edgeArrival(e);
		const edges = caret !== null && arrival ? edgesNow() : null;
		// After the runs, so a block with no hidden markers never reads where End lands.
		const at = edges && caret !== null ? landing(arrival!, caret) : null;
		if (direction !== null && edges && caret !== null) {
			const target = edges.edgeStep(caret, deps.caretMemory.side(), direction);
			if (target !== null) {
				deps.caretMemory.pin(target);
				deps.stopMoved?.();
				return true;
			}
		}
		// An arrival means the stop on the side it comes from, decided here so no paint shows another.
		// From the left at a lone edge that is what the character before the caret already says.
		const stops = edges && at !== null ? edges.stopsAt(at) : null;
		const lone = stops !== null && stops.length === 2;
		const stop = arrival?.from === 'right' ? stops?.at(-1) : lone ? null : stops?.[0];
		deps.caretMemory.pinOnArrival(e, stop ?? null);
		return false;
	}

	return {
		step,
		hiddenRunAt: (caret) => (edgesNow()?.seatOffsets(caret).length ?? 0) > 0,
		pinClickSide: (side) => {
			const caret = deps.getCaret();
			const stop = caret === null ? null : (edgesNow()?.clickStop(caret, side) ?? null);
			if (stop !== null) deps.caretMemory.pin(stop);
			else if (side === 'fresh') deps.caretMemory.noteOutside();
			deps.stopMoved?.();
		}
	};
}
