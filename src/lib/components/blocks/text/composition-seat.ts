/**
 * The selection an IME composition opened over, captured as it opens, and the composed run written
 * over it as a typed key over that selection would write. The selection is the browser's, which
 * the browser's edit has already overwritten by the commit, or one the editor holds (a finger's
 * word), whose text the DOM still shows with the run beside it. A run composed at a plain caret goes
 * to the block's write, which places it and spends the caret memory's records like any insertion.
 */

import type { NodeView } from '../../../core/node-views';
import { trimTrailingLineEnding } from '../../../core/lines';
import type { StoredAs } from '../../../schema/stored-as';
import { drawnRangeWrite } from '../editable/surface-write';

export interface CompositionSeatDeps {
	getNode: () => NodeView;
	/** The block's selection, read as the composition opens. */
	getRawSelection: () => { start: number; end: number } | null;
	storedAs: () => StoredAs;
}

/** A range the editor holds as a composition opens over it: the DOM keeps its text, and the IME
 *  composes at `at`, the browser's caret. */
export interface HeldOpening {
	range: { start: number; end: number };
	at: number;
}

export interface CompositionSeat {
	/** Capture the selection the composition opened over: `held`, or else the browser's. Call it as
	 *  the composition opens. */
	noteStart(held?: HeldOpening): void;
	/** The run `compositionend` committed, for a reading the browser's own edit left unreadable. */
	noteCommit(data: string): void;
	/** The bytes the commit should write, or null to write the DOM read as an insertion. `verbatim`
	 *  keeps a reading over the browser's selection as written; a held range is rewritten regardless. */
	relocate(after: string, verbatim?: boolean): { raw: string; caret: number } | null;
	noteEnd(): void;
}

interface CompositionWindow {
	before: string;
	range: { start: number; end: number } | null;
	/** Where the IME composed, when the editor held the range and the DOM kept its text. */
	at?: number;
	committed?: string;
}

export function createCompositionSeat(deps: CompositionSeatDeps): CompositionSeat {
	// One nullable capture rather than a stack: a composition runs from its opening to the single
	// commit `compositionend` drives.
	let started: CompositionWindow | null = null;

	return {
		noteStart: (held) => {
			const before = trimTrailingLineEnding(deps.getNode().raw);
			started = held
				? { before, range: held.range, at: held.at }
				: { before, range: deps.getRawSelection() };
		},
		noteCommit: (data) => {
			if (started) started.committed = data;
		},
		relocate: (after, verbatim = false) => {
			// A selection open at the start makes this a range replace, which the browser would do
			// literally, stranding the delimiter runs the range crossed.
			if (!started?.range || started.range.start >= started.range.end) return null;
			if (verbatim && started.at === undefined) return null;
			const typed = composedRun(started, after);
			if (typed === undefined) return null;
			const node = deps.getNode();
			const edit = drawnRangeWrite(node, started.range, typed, deps.storedAs());
			return { raw: edit.text, caret: edit.caretAfter };
		},
		noteEnd: () => {
			started = null;
		}
	};
}

/** The run the composition put over the captured range: read from the commit's reading, else the
 *  run `compositionend` committed. */
function composedRun(started: CompositionWindow, after: string): string | undefined {
	const { before, range, at, committed } = started;
	if (!range) return undefined;
	// Beside a held range's text; an IME that took some of that text as its own composed over it,
	// and its committed run is what the range takes.
	if (at !== undefined)
		return (
			replacedSpan(before, after, { start: at, end: at }) ??
			committed ??
			replacedSpan(before, after, range)
		);
	// The browser's edit can take a hidden `[` or `# ` past the range as well, leaving a read that
	// doesn't split around it; the run the composition committed replaces the range then.
	return replacedSpan(before, after, range) ?? committed;
}

/** The run the reading put over `span`, or undefined when that reading is not a replacement of
 *  exactly that span. */
function replacedSpan(
	before: string,
	after: string,
	span: { start: number; end: number }
): string | undefined {
	const length = after.length - before.length + (span.end - span.start);
	if (length < 0 || span.end > before.length) return undefined;
	if (after.slice(0, span.start) !== before.slice(0, span.start)) return undefined;
	if (after.slice(span.start + length) !== before.slice(span.end)) return undefined;
	return after.slice(span.start, span.start + length);
}
