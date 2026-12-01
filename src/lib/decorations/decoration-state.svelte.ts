/** One editor's paint over each mounted block, which the overlays, inline widgets and block classes
 *  read: each source (the find bar's highlights, each plugin's `paint`) asked one block at a time,
 *  in precedence order, and never inside a commit. */
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import type { DocumentView, NodeView } from '../core/node-views';
import { pathKey, type IndexedDecoration } from './buckets';
import {
	NO_PAINT,
	keepEqualParts,
	splitBucket,
	type PaintParts,
	type BlockSource
} from './block-paint';
import { createMarkHover, type MarkHoverTracker, type MarkIdentity } from './mark-hover';
import type { Decoration, MarkDecoration } from './types';
import { isCommitInProgress } from '../commit-scope';
import { blockNodeAt } from '../tree-operations/node-primitives';

const EMPTY_MARKS: IndexedDecoration<MarkDecoration>[] = [];
const NO_SOURCES: readonly BlockSource[] = [];

export interface DecorationEngineDeps {
	getDoc: () => DocumentView;
	/** A mark's own handler threw; `path` is the mark's. */
	onMarkError?: (path: number[], error: unknown) => void;
	/** The sources asked one block at a time, in precedence order; a reactive read. */
	blockSources?: () => readonly BlockSource[];
	/** Lands the caret where a click on a mark pressed, once its handler let it. */
	landClick?: (event: MouseEvent) => void;
}

export type DecorationEngine = {
	/** What paints over the mounted block `node` at `path`, for its reactive reads: the same arrays
	 *  come back until that block's paint changes. */
	paintOf(node: NodeView, path: readonly number[]): PaintParts;
	/** Every call into a mark's `interactive` handlers goes through here, so a throw is reported. */
	runMarkHandler(dec: MarkDecoration, call: () => void): void;
	/** A click on a mark that takes the pointer: its handler runs, then, unless it called
	 *  `preventDefault`, the caret lands where the press was. */
	clickMark(dec: MarkDecoration, event: MouseEvent): void;
	markHover: MarkHoverTracker;
};

export function createDecorationEngine(deps: DecorationEngineDeps): DecorationEngine {
	// Which source each decoration came from, read by the hover's identity.
	const sourceOf = new WeakMap<Decoration, string>();

	// Held per node, not per path: an insert above hands a path to another block.
	const combined = new WeakMap<
		NodeView,
		{ parts: readonly (readonly Decoration[])[]; paint: PaintParts }
	>();

	function paintOf(node: NodeView, path: readonly number[]): PaintParts {
		const blockSources = deps.blockSources?.() ?? NO_SOURCES;
		if (blockSources.length === 0) return NO_PAINT;
		assertNotInCommit();
		const parts = blockSources.map((source) => source.decorationsOf(node, path));
		const held = combined.get(node);
		if (held && sameItems(held.parts, parts)) return held.paint;
		parts.forEach((part, i) => {
			if (part !== held?.parts[i]) for (const dec of part) sourceOf.set(dec, blockSources[i].name);
		});
		const paint = parts.every((part) => part.length === 0)
			? NO_PAINT
			: keepEqualParts(held?.paint ?? NO_PAINT, splitBucket(parts.flat()));
		combined.set(node, { parts, paint });
		return paint;
	}

	function runMarkHandler(dec: MarkDecoration, call: () => void): void {
		try {
			call();
		} catch (error) {
			deps.onMarkError?.(dec.path, error);
		}
	}

	const markHover = createMarkHover({ identify, runHandler: runMarkHandler });

	// From the block's kept paint, not the latest answers: a mark equal to the one it replaced is
	// the object that was painted.
	function identify(dec: MarkDecoration): MarkIdentity | null {
		if (!dec.interactive?.onHover) return null;
		const node = blockNodeAt(deps.getDoc(), dec.path);
		const marks = node ? paintOf(node, dec.path).marks : EMPTY_MARKS;
		const at = marks.findIndex((m) => m.dec === dec);
		if (at < 0) return null;
		const source = sourceNameOf(dec);
		if (source === null) return null;
		const ordinal = marks
			.slice(0, at)
			.filter((m) => sourceNameOf(m.dec) === source && sameHoverRange(m.dec, dec)).length;
		return { source, path: dec.path, start: dec.start, end: dec.end, ordinal };
	}

	function sourceNameOf(dec: Decoration): string | null {
		const name = sourceOf.get(dec);
		if (name === undefined) return null;
		return deps.blockSources?.().some((source) => source.name === name) ? name : null;
	}

	return {
		paintOf,
		runMarkHandler,
		clickMark(dec, event) {
			runMarkHandler(dec, () => dec.interactive?.onClick?.(dec, event));
			if (!event.defaultPrevented) deps.landClick?.(event);
		},
		markHover
	};
}

/** A mark with `onHover` over the same block range. */
function sameHoverRange(
	d: Decoration,
	range: { path: readonly number[]; start: number; end: number }
): boolean {
	return (
		d.type === 'mark' &&
		!!d.interactive?.onHover &&
		d.start === range.start &&
		d.end === range.end &&
		pathKey(d.path) === pathKey(range.path)
	);
}

function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
	return a.length === b.length && a.every((item, i) => item === b[i]);
}

// Paint read inside a commit would see a half-applied tree.
function assertNotInCommit(): void {
	assertInvariant('paint-in-commit', () =>
		isCommitInProgress()
			? { code: 'paint-in-commit', message: 'a block asked for its paint inside a commit' }
			: null
	);
}
