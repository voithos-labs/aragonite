/**
 * The delete keys at a wrap's edge, and its look. A delete against a wrap with no text marks it and
 * the next takes it, so its hidden bytes never go unasked; a forward delete leaves the caret on the
 * side it was on; and the wrap the next letter joins shows it.
 */

import { WRAP_ATTR } from '../../../core/inline-render';
import { wrapsIn } from '../../../schema/inline-construct-policy';
import type { CaretSide, WrapEdge, WrapSurface } from '../../../schema/wrap-rules';
import { cutFromLeaf } from '../../../tree-operations/leaf-range';
import { rangeWrite } from '../editable/surface-write';

/** On the element of the wrap the next letter joins. */
const HOLDS_CARET_ATTR = 'data-holds-caret';
/** On the element of an empty wrap the next delete takes. */
const MARKED_ATTR = 'data-marked';

/** The caret's side that marks an empty wrap, by the memory holding it: the mark goes when the caret
 *  means anything else. */
const marks = new WeakMap<object, CaretSide>();

export function wrapEdge(surface: WrapSurface): WrapEdge {
	const { caretMemory } = surface;
	let read: ReturnType<WrapSurface['edges']> | undefined;
	// Read on the first question: every mounted block with a wrap draws its look as the caret moves.
	const edges = () => (read === undefined ? (read = surface.edges()) : read);
	const isMarked = () =>
		marks.has(caretMemory) && marks.get(caretMemory) === caretMemory.sideAtKey();
	const letterAt = (caret: number, side: CaretSide) => edges()?.typingOffset(caret, side) ?? null;

	/** The wraps with an edge where the caret stands. */
	function wrapsAt(caret: number) {
		const here = edges()?.seatOffsets(caret) ?? [];
		return wrapsIn(surface.getInlines).filter(
			({ start, end }) => here.includes(start) || here.includes(end)
		);
	}

	/** Takes `range` out of the text, an undo step of its own. */
	function take(range: { start: number; end: number }): void {
		const node = surface.getNode();
		void surface.writeText({
			...rangeWrite(node, cutFromLeaf(node, range, surface.storedAs())),
			intent: 'command',
			history: 'entry',
			mode: 'authored',
			source: 'delete'
		});
	}

	function show(): void {
		const caret = surface.getCaret();
		const at = caret === null ? null : letterAt(caret, caretMemory.side());
		const all = wrapsIn(surface.getInlines);
		const holding = all.findLast(
			({ content }) => at !== null && content.start <= at && at <= content.end
		);
		const drawn = surface.getEl()?.querySelectorAll(`[${WRAP_ATTR}]`) ?? [];
		drawn.forEach((el, i) => {
			const holds = holding !== undefined && all[i] === holding;
			el.toggleAttribute(HOLDS_CARET_ATTR, holds);
			el.toggleAttribute(MARKED_ATTR, holds && isMarked());
		});
	}

	return {
		deleteEmpty(caret, direction) {
			const empty = wrapsAt(caret).find(({ content }) => content.start === content.end);
			const at = letterAt(caret, caretMemory.sideAtKey());
			if (!empty || at === null) return false;
			if (direction === 'backward' ? at <= empty.start : at >= empty.end) return false;
			if (isMarked()) take(empty);
			else {
				caretMemory.pin(empty.content.start);
				marks.set(caretMemory, caretMemory.side());
				show();
			}
			return true;
		},
		keepingSide(caret, remove) {
			const here = wrapsAt(caret).at(0);
			const at = letterAt(caret, caretMemory.sideAtKey());
			const answer = remove();
			// In front of the wrap, the character before the caret says so without a stop.
			if (here && at !== null && at !== here.start) caretMemory.pin(at);
			return answer;
		},
		show
	};
}
