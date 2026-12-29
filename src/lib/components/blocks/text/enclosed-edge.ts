/**
 * The keys and the look of a construct that encloses text (`wrap`) at its edges: a delete against
 * one with no text marks it, and the next takes it, so its hidden bytes never go unasked; a forward
 * delete leaves the caret on the side it was on; and the construct the next letter joins shows it.
 */

import type { CaretMemory } from '../../../caret/caret-memory';
import type { InlineNode } from '../../../core/nodes';
import { ENCLOSED_ATTR } from '../../../core/inline-render';
import { hidingScreenOf } from '../../../browser/painted';
import type { DeleteDirection } from '../../../browser/input';
import { enclosingIn, type Enclosing } from '../../../schema/inline-construct-policy';
import type { Reading } from '../../../schema/reading';
import { marksEmpty } from '../../../caret/edge-affinity';
import type { NodeView } from '../../../core/node-views';
import type { StoredAs } from '../../../schema/stored-as';
import { cutFromLeaf } from '../../../tree-operations/leaf-range';
import { rangeWrite, type TextWrite } from '../editable/surface-write';
import { hiddenEdges, type HiddenEdges } from './edge-seat';

/** On the element of the construct the next letter joins. */
const HOLDS_CARET_ATTR = 'data-holds-caret';
/** On the element of an empty construct the next delete takes. */
const MARKED_ATTR = 'data-marked';

export interface EnclosedEdgeDeps {
	getEl(): HTMLElement | null;
	getInlines(): readonly InlineNode[];
	/** The collapsed caret's raw offset, null for a range or no caret. */
	getCaret(): number | null;
	reading: Reading;
	caretMemory: Pick<CaretMemory, 'side' | 'sideAtKey' | 'pin' | 'noteOutside'>;
	getNode(): NodeView;
	storedAs: () => StoredAs;
	writeText(write: TextWrite): unknown;
}

export interface EnclosedEdge {
	/** A one-character delete at `caret` facing a construct with no text: marks it, or takes the
	 *  marked one. False where it faces none. */
	deleteEmpty(caret: number, direction: DeleteDirection): boolean;
	/** Runs `take`, a forward delete at `caret`, and keeps the caret on the side of an edge it was on;
	 *  a construct the delete empties takes the next letter. */
	keepingSide<T>(caret: number, take: () => T): T;
	/** The caret came into the block at `offset`, past any content for the block's end: right past
	 *  such a construct it stands outside, though one with no text takes the next letter. */
	arrived(offset: number): void;
	/** The caret came in by its column: at the block's end it stands where `arrived` puts it. */
	arrivedAtColumn(): void;
	/** Puts the look on the construct's element, and takes it off the others. */
	show(): void;
}

export function createEnclosedEdge(deps: EnclosedEdgeDeps): EnclosedEdge {
	const enclosing = () => enclosingIn(deps.getInlines);

	function edgesAt(): HiddenEdges | null {
		const screen = hidingScreenOf(deps.getEl());
		return screen && hiddenEdges(deps.getInlines(), deps.getNode().raw, screen, deps.reading);
	}

	function show(): void {
		const el = deps.getEl();
		const all = el ? enclosing() : [];
		if (!el || all.length === 0) return;
		const caret = deps.getCaret();
		const side = deps.caretMemory.side();
		const holding = caret === null ? null : (edgesAt()?.enclosing(caret, side) ?? null);
		el.querySelectorAll(`[${ENCLOSED_ATTR}]`).forEach((drawn, i) => {
			const holds = holding !== null && all[i]?.start === holding.start;
			drawn.toggleAttribute(HOLDS_CARET_ATTR, holds);
			drawn.toggleAttribute(MARKED_ATTR, holds && marksEmpty(side));
		});
	}

	/** Takes an empty construct whole, an undo step of its own. */
	function remove({ start, end }: Enclosing): void {
		const node = deps.getNode();
		void deps.writeText({
			...rangeWrite(node, cutFromLeaf(node, { start, end }, deps.storedAs())),
			intent: 'command',
			history: 'entry',
			mode: 'authored',
			source: 'delete'
		});
	}

	function arrived(offset: number): void {
		const last = deps.getInlines().at(-1)?.end ?? 0;
		const past = (each: Enclosing) =>
			each.end === Math.min(offset, last) && each.content.start < each.content.end;
		if (enclosing().some(past)) deps.caretMemory.noteOutside();
	}

	return {
		deleteEmpty(caret, direction) {
			if (enclosing().length === 0) return false;
			const side = deps.caretMemory.sideAtKey();
			const faced = edgesAt()?.emptyFacing(caret, side, direction);
			if (!faced) return false;
			if (marksEmpty(side)) remove(faced);
			else {
				deps.caretMemory.pin(faced.content.start, true);
				show();
			}
			return true;
		},
		keepingSide(caret, take) {
			const stop =
				enclosing().length === 0
					? null
					: (edgesAt()?.stopToKeep(caret, deps.caretMemory.sideAtKey()) ?? null);
			const answer = take();
			if (stop !== null) deps.caretMemory.pin(stop);
			return answer;
		},
		arrived,
		arrivedAtColumn() {
			const caret = deps.getCaret();
			const last = enclosing().at(-1);
			if (caret !== null && last && caret >= last.content.end) arrived(Infinity);
		},
		show
	};
}
