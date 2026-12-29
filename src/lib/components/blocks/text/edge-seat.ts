/**
 * Where a byte typed at a construct's hidden edge goes: a marker run drawn at zero width leaves one
 * screen position standing for several raw offsets. The letter joins what the visible character
 * before the position is in (at a line start, the one after) unless the caret memory's record says
 * otherwise; a `never-extend` kind takes nothing at its edge, a plugin's marker side gives every
 * letter to the side its pair calls its text, and the render has the last word
 * (live-mode.md § 2), since a position that reads right can parse wrong.
 */

import type { AnyInlineKind, InlineNode } from '../../../core/nodes';
import type { EdgeAffinity } from '../../../caret/edge-affinity';
import { constructContentRange, inlineDescendants, readInline } from '../../../core/inline';
import {
	CONTENT_VISIBILITY,
	renderedText,
	visibleRuns,
	type VisibilityContext
} from '../../../core/inline/visibility';
import type { ContentRange } from '../../../core/inline';
import type { ClickSide } from './click-side';
import {
	getInlineConstructPolicy,
	getInlineMarkPolicy,
	enclosingIn,
	hasTwoStops,
	markerSideEdge,
	type Enclosing
} from '../../../schema/inline-construct-policy';
import type { GrammarView } from '../../../schema/block-openers';
import type { Reading } from '../../../schema/reading';
import { insertsExactly } from './screen-diff';
import type { CaretMemory } from '../../../caret/caret-memory';
import {
	insertedText,
	type InsertionPlacement,
	type PlacedEdit
} from '../../../caret/next-insertion';
import type { HeldSpaceView } from '../../../caret/held-space';
import type { NodeView } from '../../../core/node-views';
import { resolvedInlineContent } from '../../../core/inline/inline-cache';
import { withOwnEnding } from '../editable/surface-write';
import { hidingScreenOf } from '../../../browser/painted';
import { resolveMarkedInsertion } from './pending-mark-insert';
import { recordMarkerRunRead } from '../../../perf/instruments';
import { trimTrailingLineEnding } from '../../../core/lines';
import { isBetweenRuns, type BlockAutoPairs } from './auto-pair-record';

/** One block's hidden marker runs on one screen, read once for every edge question a key press
 *  asks. `reading` must be the one `inlines` was read with, or a reference link reads as brackets. */
export interface HiddenEdges {
	/** Every raw offset the caret's screen position allows: each boundary in a stretch of abutting
	 *  hidden runs, never an offset inside a run's bytes, which may exclude the caret itself. */
	seatOffsets(caret: number): readonly number[];
	/** The raw offset `typed` is written at with `record` on the caret memory: the caret itself
	 *  where no hidden edge moves it. */
	typingOffset(caret: number, record: EdgeAffinity | null, typed?: string): number;
	/** The two stops of the edge the caret sits at of a construct that has one on each side, or null
	 *  where it's at no such edge or a stop doesn't take a typed letter. */
	chipStops(caret: number): { inside: number; outside: number } | null;
	/** The stop a click on `side` of the edge at `caret` means; null where the edge has no stops, or
	 *  'outside' names the one for `fresh`. */
	clickStop(caret: number, side: NonNullable<ClickSide>): number | null;
	/** Every stop at the caret's position, ascending: three around a construct enclosing no text, or
	 *  where two constructs touch. Null as `chipStops`. */
	stopsAt(caret: number): readonly number[] | null;
	/** The construct that encloses the text a letter typed at `caret` joins. */
	enclosing(caret: number, record: EdgeAffinity | null): Enclosing | null;
	/** The construct enclosing no text whose edge the caret sits at, where `direction` faces it. */
	emptyFacing(
		caret: number,
		record: EdgeAffinity | null,
		direction: 'backward' | 'forward'
	): Enclosing | null;
	/** The stop the caret means that nothing beside it would say once a forward delete is done. */
	stopToKeep(caret: number, record: EdgeAffinity | null): number | null;
	/** The stop a plain arrow press moves the typing offset to, one past the current one in its
	 *  direction, or null when the press moves the caret as usual. */
	edgeStep(
		caret: number,
		record: EdgeAffinity | null,
		direction: 'backward' | 'forward'
	): number | null;
	/** The offset a closer byte typed at `caret` types over: the first byte equal to `typed` in the
	 *  hidden closer of a mark at the caret's screen position, from either raw offset of it. */
	closerByteAt(caret: number, typed: string): number | null;
	/** `typed`, inserted at `at`, written where the edge rule puts it, or null where it already
	 *  lands there. `caret` counts only where it names the same screen position as `at`. */
	relocate(
		at: number,
		typed: string,
		record: EdgeAffinity | null,
		caret?: number
	): PlacedEdit | null;
}

export function hiddenEdges(
	inlines: readonly InlineNode[],
	raw: string,
	screen: VisibilityContext,
	reading: Reading
): HiddenEdges {
	const { grammar } = reading;
	const runs = markerRuns(inlines, raw, screen, grammar);
	const positionAt = (caret: number): ScreenPosition | null => {
		const run = runAt(caret, runs);
		return run && screenPosition(run, runs);
	};
	const seatOffsets = (caret: number): readonly number[] => {
		const position = positionAt(caret);
		return position ? position.offsets.filter((at) => takesNothingInside(position, at)) : [];
	};
	let shownBefore: string | null = null;

	/** The offset the edge rule writes `typed` at, which may be the caret's own; null where the
	 *  caret is at no hidden edge or no offset there keeps the screen. */
	function seat(caret: number, record: EdgeAffinity | null, typed: string): number | null {
		const run = runAt(caret, runs);
		if (!run || !getInlineConstructPolicy(run.kind)) return null;
		const content = contentBounds(inlines);
		// What the user sees, asked of the renderer (G4.33), in the content reading: a placement
		// only adds bytes, so no reading of it can license dropping one.
		const shown = (bytes: string, end: number): string =>
			renderedText(
				readInline(bytes, content.start, end, reading.resolver, grammar),
				bytes,
				CONTENT_VISIBILITY,
				{ grammar }
			);
		const before = (shownBefore ??= shown(raw, content.end));
		const alone = renderedText(
			readInline(typed, 0, typed.length, reading.resolver, grammar),
			typed,
			CONTENT_VISIBILITY,
			{ grammar }
		);
		// Text holding syntax shows less than its bytes, so an offset where the screen gains what
		// those bytes show on their own holds too.
		const holdsFor =
			(text: string, shows: string) =>
			(offset: number): boolean => {
				const after = shown(
					raw.slice(0, offset) + text + raw.slice(offset),
					content.end + text.length
				);
				return (
					insertsExactly(before, after, text) ||
					(shows !== text && insertsExactly(before, after, shows))
				);
			};
		const holds = holdsFor(typed, alone);
		const candidates = candidateOffsets(screenPosition(run, runs), record, caret, raw, inlines);
		// A paste holding syntax goes where a letter goes, wherever the screen holds it there too.
		const letter = alone === typed ? undefined : candidates.find(holdsFor(PROBE_BYTE, PROBE_BYTE));
		if (letter !== undefined && holds(letter)) return letter;
		return candidates.find(holds) ?? null;
	}
	const typingOffset = (caret: number, record: EdgeAffinity | null, typed = PROBE_BYTE): number =>
		seat(caret, record, typed) ?? caret;

	const stopped = (caret: number) =>
		positionAt(caret)?.runs.filter((run) => hasTwoStops(run.kind)) ?? [];

	function stopsAt(caret: number): readonly number[] | null {
		const all = [...new Set(stopped(caret).flatMap(({ start, end }) => [start, end]))];
		if (all.length === 0) return null;
		all.sort((a, b) => a - b);
		return all.every((offset) => typingOffset(caret, { offset }) === offset) ? all : null;
	}

	function chipStops(caret: number): { inside: number; outside: number } | null {
		if (!stopsAt(caret)) return null;
		const [{ start, end, leading }] = stopped(caret);
		return leading ? { inside: end, outside: start } : { inside: start, outside: end };
	}

	return {
		seatOffsets,
		typingOffset,
		chipStops,
		stopsAt,
		clickStop: (caret, side) => {
			if (side === 'inside') return chipStops(caret)?.inside ?? null;
			if (side !== 'fresh') return stopsAt(caret)?.at(side === 'before' ? 0 : -1) ?? null;
			// Both sides of a construct with no text are here, and the line ends past the second.
			const position = positionAt(caret);
			const empty = position?.runs.some((run) => enclosesNothing(run.node));
			return position && empty ? outsideOffset(position, 'last') : null;
		},
		enclosing: (caret, record) => {
			const at = typingOffset(caret, record);
			const holds = ({ content }: Enclosing) => content.start <= at && at <= content.end;
			return enclosingIn(() => inlines).findLast(holds) ?? null;
		},
		stopToKeep: (caret, record) => {
			const run = stopped(caret)[0];
			if (!run?.node.content) return null;
			const at = typingOffset(caret, record);
			return at === run.span.start ? null : at;
		},
		edgeStep: (caret, record, direction) => {
			const stops = stopsAt(caret);
			if (!stops) return null;
			const current = typingOffset(caret, record);
			const ahead =
				direction === 'forward'
					? stops.find((offset) => offset > current)
					: stops.findLast((offset) => offset < current);
			return ahead ?? null;
		},
		emptyFacing: (caret, record, direction) => {
			const empty = positionAt(caret)?.runs.find((run) => enclosesNothing(run.node));
			if (!empty) return null;
			const at = typingOffset(caret, record);
			const { start, end } = empty.span;
			const faces = direction === 'backward' ? at > start : at < end;
			return faces ? (empty.node as Enclosing) : null;
		},
		closerByteAt: (caret, typed) => {
			for (const each of positionAt(caret)?.runs ?? []) {
				if (each.leading || !getInlineMarkPolicy(each.kind)) continue;
				for (let at = each.start; at < each.end; at++) if (raw[at] === typed) return at;
			}
			return null;
		},
		relocate: (at, typed, record, caret = at) => {
			const samePosition = caret === at || seatOffsets(at).includes(caret);
			const offset = seat(samePosition ? caret : at, record, typed);
			if (offset === null || offset === at) return null;
			const lo = Math.min(offset, at);
			const hi = Math.max(offset, at);
			const crossed = [...inlineDescendants(inlines)].flatMap((node) => {
				const content = constructContentRange(node);
				const edge = (each: number) => each >= lo && each <= hi;
				return content && (edge(content.start) || edge(content.end)) ? [node.kind] : [];
			});
			return {
				text: raw.slice(0, offset) + typed + raw.slice(offset),
				caretAfter: offset + typed.length,
				crossed
			};
		}
	};
}

// ── One block's placement of what is typed ──────────────────────────────────

export interface TypedPlacementDeps {
	getEl: () => HTMLElement | null;
	/** The block, whose displayed text an insertion goes into. */
	getNode: () => NodeView;
	reading: Reading;
	caretMemory: Pick<CaretMemory, 'side' | 'noteOutside'>;
	/** The block's held space (`caret/held-space.ts`), read lazily: the block makes it later. */
	heldSpace: () => HeldSpaceView;
	/** The block's view of the empty pair the auto-pair wrote, whose middle holds what is typed. */
	ownPairs: Pick<BlockAutoPairs, 'ownPair'>;
}

/** Where text typed into a block lands while its screen hides markers, and how a pending mark wraps
 *  it: the step every insertion's write passes, and the read for the places that decide earlier. */
export interface TypedPlacement {
	/** The block's step in every insertion's write (`next-insertion.ts`). */
	insertion: InsertionPlacement;
	/** The offset a byte typed at `caret` now lands at, for the auto-pair, which decides at
	 *  `beforeinput`. */
	offsetFor(caret: number, typed: string): number;
	/** A byte of a hidden closer was typed over at `from`, leaving `to`: the next letter types
	 *  outside the construct, unless a held space waits for the rest of that closer. */
	passCloser(from: number, to: number): void;
}

export function createTypedPlacement(deps: TypedPlacementDeps): TypedPlacement {
	// The tree of `text`, which is the block's own unless a held space was lifted out of it.
	const inlinesOf = (text: string): InlineNode[] => {
		const node = deps.getNode();
		const raw = withOwnEnding(node, text);
		return resolvedInlineContent(raw === node.raw ? node : { ...node, raw }, deps.reading);
	};
	// Text typed between the twins of the auto-pair's own empty pair stays there, however it arrives,
	// even where a later run makes a twin a hidden marker.
	const inOwnPair = (text: string, at: number): boolean => {
		const pair = deps.ownPairs.ownPair(text);
		return pair !== null && isBetweenRuns(pair, at);
	};
	return {
		insertion: {
			place: (before, edit, at, side, caret) => {
				if (inOwnPair(before, at)) return null;
				const screen = hidingScreenOf(deps.getEl());
				if (!screen) return null;
				const edges = hiddenEdges(inlinesOf(before), before, screen, deps.reading);
				return edges.relocate(at, insertedText(before, edit, at), side, caret);
			},
			mark: (before, edit, at, marks, side) => {
				const screen = hidingScreenOf(deps.getEl());
				if (!screen) return null;
				const inlines = inlinesOf(before);
				const seat = inOwnPair(before, at)
					? at
					: hiddenEdges(inlines, before, screen, deps.reading).typingOffset(at, side);
				const typed = insertedText(before, edit, at);
				const marked = resolveMarkedInsertion(before, seat, typed, marks, inlines, deps.reading);
				return marked && { text: marked.raw, caretAfter: marked.caret };
			}
		},
		offsetFor: (caret, typed) => {
			const screen = hidingScreenOf(deps.getEl());
			if (!screen) return caret;
			const node = deps.getNode();
			// The closer a held space was written past is still the caret's to type over.
			const inside = deps.heldSpace().at() === caret ? deps.heldSpace().inside() : null;
			if (inside !== null && node.raw[inside] === typed) return inside;
			if (inOwnPair(trimTrailingLineEnding(node.raw), caret)) return caret;
			const inlines = resolvedInlineContent(node, deps.reading);
			const edges = hiddenEdges(inlines, node.raw, screen, deps.reading);
			return (
				edges.closerByteAt(caret, typed) ??
				edges.typingOffset(caret, deps.caretMemory.side(), typed)
			);
		},
		passCloser: (from, to) => {
			const held = deps.heldSpace();
			const raw = deps.getNode().raw;
			if (held.inside() === from && raw[to] === raw[from]) held.passCloser(to);
			else deps.caretMemory.noteOutside();
		}
	};
}

/** A byte stands in for whatever the user types next: a letter, which pairs with nothing, so the
 *  render's verdict is about the offset and not about the byte. */
export const PROBE_BYTE = 'a';

/** The constructs whose content holds the character at `at`, outermost first: the chain a letter
 *  there belongs to, which a letter typed beside it joins. */
export function constructsCovering(inlines: readonly InlineNode[], at: number): InlineNode[] {
	const chain: InlineNode[] = [];
	for (let level: readonly InlineNode[] | undefined = inlines; level;) {
		const holder: InlineNode | undefined = level.find((node) => {
			if (node.kind === 'text') return false;
			const content = constructContentRange(node) ?? node;
			return content.start <= at && at < content.end;
		});
		if (!holder) break;
		chain.push(holder);
		level = holder.children;
	}
	return chain;
}

// ── Internal ─────────────────────────────────────────────────────────────────

interface MarkerRun {
	start: number;
	end: number;
	/** The opener's run; its near side is outside the construct, its far side inside. */
	leading: boolean;
	kind: AnyInlineKind;
	node: InlineNode;
	/** The construct's own bytes, which bound where a `never-extend` row admits a candidate. */
	span: ContentRange;
	/** What the construct shows; a letter typed from its start to its end joins it. */
	content: ContentRange;
	/** A plugin's marker side: all marker, its content the edge where a typed letter always goes. */
	marker: boolean;
}

/** One screen position: its boundary offsets ascending, and the runs that meet there. */
interface ScreenPosition {
	offsets: number[];
	runs: MarkerRun[];
}

/** The offsets to try, best first: a chip stop the position holds, the offset the record or the
 *  character beside the position names, the rest nearest it, then the caret; none in a never-extend. */
function candidateOffsets(
	position: ScreenPosition,
	record: EdgeAffinity | null,
	caretOffset: number,
	raw: string,
	inlines: readonly InlineNode[]
): number[] {
	const pinned =
		typeof record === 'object' && record !== null && position.offsets.includes(record.offset)
			? record.offset
			: null;
	const preferred =
		record === 'outside'
			? outsideOffset(position, 'first')
			: neighbourOffset(position, raw, inlines);
	const ranked = [...(pinned === null ? [] : [pinned]), preferred];
	// Nearest the preferred offset, never by the caret's own, so every raw offset of the position
	// falls back alike; the caret comes last for an offset inside a run, which no boundary lists.
	const rest = position.offsets
		.filter((offset) => !ranked.includes(offset))
		.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
	return [...new Set([...ranked, ...rest, caretOffset])].filter((offset) =>
		takesNothingInside(position, offset)
	);
}

/** The offset where a letter joins exactly what the visible character beside the position is in
 *  (before it, or after it at a line start), and the text of every marker side meeting here. */
function neighbourOffset(
	position: ScreenPosition,
	raw: string,
	inlines: readonly InlineNode[]
): number {
	const { offsets } = position;
	const lo = offsets[0];
	const hi = offsets[offsets.length - 1];
	const lineStart = lo === contentBounds(inlines).start || raw[lo - 1] === '\n';
	const edgeOf = (node: InlineNode) => getInlineConstructPolicy(node.kind)?.edgeAffinity;
	const wanted = new Set(
		constructsCovering(inlines, lineStart ? hi : lo - 1).filter(
			(node) => edgeOf(node) !== 'never-extend' && !(lineStart && edgeOf(node) === 'two-stop')
		)
	);
	// A construct enclosing no text has no character to follow, and takes the letters typed at it.
	for (const { node } of position.runs) if (enclosesNothing(node)) wanted.add(node);
	const order = lineStart ? [...offsets].reverse() : offsets;
	const found = order.find((offset) =>
		position.runs.every((run) => joins(run, offset) === (run.marker || wanted.has(run.node)))
	);
	return found ?? (lineStart ? hi : lo);
}

const enclosesNothing = ({ content }: InlineNode): boolean =>
	content !== undefined && content.start === content.end;

/** The offset where a letter joins the fewest constructs meeting here: past every closer and
 *  before every opener, `which` of them where an empty construct has two. */
function outsideOffset({ offsets, runs }: ScreenPosition, which: 'first' | 'last'): number {
	const depth = (offset: number) => runs.filter((run) => joins(run, offset)).length;
	const order = which === 'first' ? offsets : [...offsets].reverse();
	return order.reduce((best, offset) => (depth(offset) < depth(best) ? offset : best));
}

/** Whether a letter typed at `offset` lands in `run`'s construct: for a marker side, anywhere on
 *  its text's side of it, so sides stacked at one position share an offset. */
const joins = (run: MarkerRun, offset: number): boolean => {
	if (run.marker) return run.leading ? offset >= run.content.start : offset <= run.content.end;
	return run.content.start <= offset && offset <= run.content.end;
};

/** Whether `offset` lies outside every never-extend construct meeting at the position, which is all
 *  such a row allows: half a URL is not a URL, and half an escape is a literal backslash. */
const takesNothingInside = (position: ScreenPosition, offset: number): boolean =>
	position.runs.every(
		(run) =>
			getInlineConstructPolicy(run.kind)?.edgeAffinity !== 'never-extend' ||
			offset <= run.span.start ||
			offset >= run.span.end
	);

/** The stretch of abutting runs `run` belongs to: its boundary offsets, and the runs in it. */
function screenPosition(run: MarkerRun, runs: readonly MarkerRun[]): ScreenPosition {
	let lo = run.start;
	let hi = run.end;
	for (let grew = true; grew;) {
		grew = false;
		for (const other of runs) {
			if (other.start > hi || other.end < lo) continue;
			if (other.start < lo) {
				lo = other.start;
				grew = true;
			}
			if (other.end > hi) {
				hi = other.end;
				grew = true;
			}
		}
	}
	const here = runs.filter((other) => other.start >= lo && other.end <= hi);
	const bounds = new Set([lo, hi, ...here.flatMap((other) => [other.start, other.end])]);
	return { offsets: [...bounds].sort((a, b) => a - b), runs: here };
}

/** The bytes the inline tree covers, which is the block's content range, read off the tree rather
 *  than passed in as a second parameter that could disagree with it. */
function contentBounds(inlines: readonly InlineNode[]): ContentRange {
	return { start: inlines[0].start, end: inlines[inlines.length - 1].end };
}

/** Every construct marker run, in pre-order. */
function markerRuns(
	inlines: readonly InlineNode[],
	raw: string,
	screen: VisibilityContext,
	grammar: GrammarView
): MarkerRun[] {
	recordMarkerRunRead();
	const runs: MarkerRun[] = [];
	for (const node of inlineDescendants(inlines)) {
		const own = constructContentRange(node);
		const side = own ? null : markerSideEdge(node);
		const content = own ?? side ?? paintedRange(node, raw, screen, grammar);
		if (!content) continue;
		const span = { start: node.start, end: node.end };
		const run = { kind: node.kind, node, span, content, marker: side !== null };
		if (node.start < content.start) {
			runs.push({ ...run, start: node.start, end: content.start, leading: true });
		}
		if (content.end < node.end) {
			runs.push({ ...run, start: content.end, end: node.end, leading: false });
		}
	}
	return runs;
}

/** The run `offset` sits in, boundaries and interior included (a caret can be handed the middle of
 *  a doubled code fence); the last in pre-order, so the innermost construct wins. */
const runAt = (offset: number, runs: readonly MarkerRun[]): MarkerRun | null =>
	runs.reduce<MarkerRun | null>(
		(found, run) => (offset >= run.start && offset <= run.end ? run : found),
		null
	);

/** What a childless construct draws, as the outer bounds of its visible runs in the block's own
 *  mode, asked of the render (G4.33); `painted-contiguity.property` holds it contiguous. */
function paintedRange(
	node: InlineNode,
	raw: string,
	screen: VisibilityContext,
	grammar: GrammarView
): ContentRange | null {
	if (node.kind === 'text') return null;
	const painted = visibleRuns([node], raw, screen, { grammar }).filter(
		(run) => run.visible && run.text !== ''
	);
	if (painted.length === 0) return null;
	return { start: painted[0].start, end: painted[painted.length - 1].end };
}
