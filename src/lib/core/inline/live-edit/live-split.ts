/**
 * The live-mode split rewrite (live-mode.md § 4.4 close-and-reopen): Enter inside a construct
 * closes it before the cut and reopens it after, so neither half strands a run the user never
 * saw. Bytes stay candidates until the parser agrees; null leaves `splitNode`'s literal cut.
 */

import {
	constructContentRange,
	constructHoldsOffset,
	constructKinds,
	getContentRange,
	inlineDescendants,
	isProseKind,
	readInline
} from '../index';
import { CONTENT_VISIBILITY, paintsOnlyChrome, renderedText } from '../visibility';
import { readBack, shownOf } from './read-back';
import type { Reading } from '../../../schema/reading';
import type { StoredAs } from '../../../schema/stored-as';
import type { AnyInlineKind, InlineNode } from '../../nodes';
import type { NodeView } from '../../node-views';
import { isBlankText, readsAsBlankLine, trimTrailingLineEnding } from '../../lines';
import {
	chordSpelling,
	closeBefore,
	closesAndReopens,
	reopenAfter,
	type CutConstruct
} from './close-reopen';
import {
	getInlineConstructPolicy,
	enclosingIn,
	markerSideEdge,
	type SplitBehavior
} from '../../../schema/inline-construct-policy';
import type { GrammarView } from '../../../schema/block-openers';
import { isInlineWidget } from '../inline-widgets';

// ── The rewrite ──────────────────────────────────────────────────────────────

/** Where each half of a split is stored: the first in the block's own slot, the second where the
 *  split puts it (the next slot, or a new list item's first). */
export interface SplitStores {
	first: StoredAs;
	second: StoredAs;
	/** Text the second half lands behind on its line (a paste's last line): the half reads there
	 *  as it reads alone, in its chord's marker where its own can't open after that text. */
	behind?: string;
}

/** The two halves with the cut's constructs closed and reopened, or null to keep the literal cut. */
export function rebalanceLiveSplit(
	node: NodeView,
	offset: number,
	firstRaw: string,
	secondRaw: string,
	stores: SplitStores
): { firstRaw: string; secondRaw: string } | null {
	const { reading } = stores.first;
	const read = readSplitBytes(node, offset, firstRaw, secondRaw);
	if (read === null) return null;
	const inlines = readInline(
		read.raw,
		read.contentStart,
		read.contentEnd,
		reading.resolver,
		reading.grammar
	);
	// Markers standing over nothing are all on screen (live-mode.md § 4.1), so closing and
	// reopening them would move delimiters the user is looking at: the literal cut stands.
	if (paintsOnlyChrome(inlines, read.raw, { grammar: reading.grammar })) return null;
	const whole = wholeConstructEdge(inlines, offset, read.raw, reading.grammar);
	const moved = sideOuterEdge(inlines, whole ?? offset) ?? whole;
	const at = moved ?? offset;
	const bytes = moved === null ? read : { ...read, cut: moved };
	const chain = splittableChainAt(inlines, at);
	// An empty chain with the cut where the caller put it is a cut no construct touches, and the
	// literal halves are already right; a cut that moved is a rewrite in its own right.
	if (chain === null || (chain.length === 0 && moved === null)) return null;
	const seam = seamParts(bytes, chain, at);
	const candidates = [
		assemble(bytes, seam),
		assembleSpaceOutside(bytes, seam),
		assembleDroppingTerminalTrivia(bytes, seam),
		stores.behind && !chain.some((link) => link.closesFirst)
			? assembleInChordMarkers(bytes, seam, chain)
			: null
	];
	for (const candidate of candidates) {
		// The dropped bytes are the check's business, not the caller's: what the caller gets back
		// is the two halves, whatever the candidate had to declare to earn them.
		if (candidate !== null && parsesBack(bytes, seam, candidate, stores)) {
			return { firstRaw: candidate.firstRaw, secondRaw: candidate.secondRaw };
		}
	}
	return null;
}

/** Where a cut at `offset` of `node` lands: the nearer edge of a construct that splits whole and
 *  holds it, `offset` itself anywhere else. */
export function cutOutsideWhole(node: NodeView, offset: number, reading: Reading): number {
	if (!isProseKind(node.kind)) return offset;
	const { start, end } = getContentRange(node);
	const inlines = readInline(node.raw, start, end, reading.resolver, reading.grammar);
	return wholeConstructEdge(inlines, offset, node.raw, reading.grammar) ?? offset;
}

/** Where a cut at `offset` of `node` falls: outside a construct whose enclosed text it stands at an
 *  end of, and at the text start past only hidden openers, a first half with no text in it. */
export function cutPastHiddenOpeners(node: NodeView, offset: number, reading: Reading): number {
	if (!reading.hidesDelimitersAtCaret() || !isProseKind(node.kind)) return offset;
	const { start, end } = getContentRange(node);
	// At either end of the text a construct encloses, the construct stays whole.
	const edge = enclosingIn(() =>
		readInline(node.raw, start, end, reading.resolver, reading.grammar)
	).find(({ content }) => offset === content.end || offset === content.start);
	if (edge) {
		const outer = offset === edge.content.end ? edge.end : edge.start;
		return cutPastHiddenOpeners(node, outer, reading);
	}
	// A letter, digit or space is text the first half keeps, so no parse is needed to say no.
	if (offset <= start || offset > end || /[\p{L}\p{N}\s]/u.test(node.raw.slice(start, offset))) {
		return offset;
	}
	const inlines = readInline(node.raw, start, end, reading.resolver, reading.grammar);
	// Markers standing over nothing are on screen, so a cut between them is where it looks.
	if (paintsOnlyChrome(inlines, node.raw, { grammar: reading.grammar })) return offset;
	// A cut inside a construct split whole (past an escape's hidden `\`) moves as the split's does.
	const cut = wholeConstructEdge(inlines, offset, node.raw, reading.grammar) ?? offset;
	return halfEdges([...inlineDescendants(inlines)], cut).before <= start ? start : offset;
}

// ── What the caller already decided ──────────────────────────────────────────

/** The original bytes, plus what each half carries beyond the content it took: the padding line
 *  ending, or a structural suffix the split has already moved (a setext underline). */
interface SplitBytes {
	raw: string;
	contentStart: number;
	contentEnd: number;
	/** Where the second half's content begins in `raw`, past a line ending the cut consumed. */
	cut: number;
	firstResidue: string;
	secondResidue: string;
}

/**
 * Read the caller's two halves back against the original, so a cut this rewrite did not make (a
 * container body-write rule, a suffix move, a consumed line ending) shows up as a failed match.
 */
function readSplitBytes(
	node: NodeView,
	offset: number,
	firstRaw: string,
	secondRaw: string
): SplitBytes | null {
	if (!isProseKind(node.kind)) return null;
	const raw = node.raw;
	const { start, end } = getContentRange(node);
	if (offset <= start || offset >= end) return null;
	if (!firstRaw.startsWith(raw.slice(0, offset))) return null;
	for (let cut = offset; cut <= offset + 2 && cut < end; cut++) {
		const body = raw.slice(cut, end);
		if (!secondRaw.startsWith(body)) continue;
		return {
			raw,
			contentStart: start,
			contentEnd: end,
			cut,
			firstResidue: firstRaw.slice(offset),
			secondResidue: secondRaw.slice(body.length)
		};
	}
	return null;
}

// ── The chain ────────────────────────────────────────────────────────────────

/** What a cut inside `node` does: an `inline()` construct's `split`, else its kind's row, else
 *  `whole` for a widget, no part of which stands alone. Undefined for a node with no say. */
export function splitBehaviorOf(
	node: InlineNode,
	raw: string,
	grammar: GrammarView
): SplitBehavior | undefined {
	const declared =
		node.syntaxClaim?.split ??
		getInlineConstructPolicy(node.kind)?.splitBehavior ??
		grammar.inlines?.().get(node.kind)?.split;
	if (declared) return declared;
	return isInlineWidget(node, raw, grammar) ? 'whole' : undefined;
}

/** Where a cut inside a construct split whole (a URL, an escape, a widget) moves to: the edge the
 *  caret was nearer, so the construct goes whole to one half (`docs/design/live-mode.md` § 4.4). */
function wholeConstructEdge(
	inlines: readonly InlineNode[],
	offset: number,
	raw: string,
	grammar: GrammarView
): number | null {
	let found: number | null = null;
	let claimed: InlineNode | null = null;
	for (const node of inlineDescendants(inlines)) {
		const within = claimed !== null && node !== claimed && node.syntaxClaim === claimed.syntaxClaim;
		if (node.syntaxClaim && !within) claimed = node;
		const takesWhole = splitBehaviorOf(node, raw, grammar) === 'whole';
		if (takesWhole && offset > node.start && offset < node.end) {
			// An own-syntax link's text carries its claim's `split`: the text says which side the
			// caret is nearer, and the cut leaves the claim there, never at the text's own edge.
			const whole = within && claimed!.syntaxClaim?.split === 'whole' ? claimed! : node;
			found = offset - node.start <= node.end - offset ? whole.start : whole.end;
		}
	}
	return found;
}

/** Where a cut that would part a marker side from its text moves to: past every such side, so each
 *  stays on the half holding its text, as a fresh start lands outside it (`live-mode.md` § 4.2). */
function sideOuterEdge(inlines: readonly InlineNode[], offset: number): number | null {
	const sides: { node: InlineNode; textAfter: boolean }[] = [];
	for (const node of inlineDescendants(inlines)) {
		const edge = markerSideEdge(node);
		if (edge) sides.push({ node, textAfter: edge.start === node.end });
	}
	if (sides.length === 0) return null;
	const nodes = [...inlineDescendants(inlines)];
	let at = offset;
	for (let hops = 0; hops < sides.length; hops++) {
		const { before, after } = halfEdges(nodes, at);
		const parted = sides.find(({ node, textAfter }) =>
			textAfter ? node.end === before : node.start === after
		);
		if (!parted) break;
		at = parted.textAfter ? parted.node.start : parted.node.end;
	}
	return at === offset ? null : at;
}

/** Where each half of a cut at `at` really ends and starts: a construct with none of its content
 *  on one side of the cut goes whole to the other half, its hidden run with it. */
function halfEdges(nodes: readonly InlineNode[], at: number): { before: number; after: number } {
	let [before, after] = [at, at];
	for (let grew = true; grew;) {
		grew = false;
		for (const node of nodes) {
			const content = constructContentRange(node);
			if (content?.start === before && node.start < before) [before, grew] = [node.start, true];
			if (content?.end === after && node.end > after) [after, grew] = [node.end, true];
		}
	}
	return { before, after };
}

/** Every construct holding `offset`, outermost first, or null when one cannot be cut open, since
 *  cutting the constructs inside it would strand its pair. Exported for the depth test. */
export function splittableChainAt(
	inlines: readonly InlineNode[],
	offset: number
): CutConstruct[] | null {
	const chain: CutConstruct[] = [];
	const holds = (node: InlineNode): boolean => constructHoldsOffset(node, offset);
	for (const node of inlineDescendants(inlines, holds)) {
		if (!holds(node)) continue;
		const content = constructContentRange(node);
		if (!content) return null;
		const closesFirst = splitsFirst(node);
		if (!closesFirst && !closesAndReopens(node.kind)) return null;
		chain.push({
			...(closesFirst && { closesFirst }),
			kind: node.kind,
			start: node.start,
			end: node.end,
			contentStart: content.start,
			contentEnd: content.end
		});
	}
	return chain;
}

// ── Candidates ───────────────────────────────────────────────────────────────

/** Whether a cut in `node` leaves it with the first half, the text after the cut plain. */
const splitsFirst = (node: InlineNode) =>
	getInlineConstructPolicy(node.kind)?.splitBehavior === 'close-first';

interface SeamParts {
	/** Bytes before the cut, the block's own marker prefix included. */
	head: string;
	closers: string;
	openers: string;
	/** Bytes after the cut, up to the block's content end. */
	tail: string;
	closed: AnyInlineKind[];
	reopened: AnyInlineKind[];
}

interface RebalancedHalves {
	firstRaw: string;
	secondRaw: string;
	/** Bytes this candidate left out, which the conservation check then expects to be missing. */
	droppedTail?: string;
}

/** A side with no content takes the whole construct, since live mode never writes a pair
 *  enclosing nothing. */
function seamParts(bytes: SplitBytes, chain: readonly CutConstruct[], offset: number): SeamParts {
	const left = closeBefore(bytes.raw, chain, offset);
	const closed = chain.filter((link) => link.closesFirst);
	const right = reopenAfter(
		bytes.raw,
		chain.filter((link) => !link.closesFirst),
		bytes.cut
	);
	// The second half leaves out each closer the first half wrote.
	let [tail, from] = ['', right.start];
	for (const link of [...closed].reverse()) {
		tail += bytes.raw.slice(from, link.contentEnd);
		from = link.end;
	}
	tail += bytes.raw.slice(from, bytes.contentEnd);
	// A line ending right past the closers ends the first half, as a cut on a line ending does.
	const ended = right.openers === '' ? (/^\r?\n/.exec(tail)?.[0] ?? '') : '';
	return {
		head: bytes.raw.slice(0, left.end),
		closers: left.closers,
		openers: right.openers,
		tail: tail.slice(ended.length),
		closed: left.closed.map((link) => link.kind),
		reopened: right.reopened.map((link) => link.kind)
	};
}

const assemble = (bytes: SplitBytes, seam: SeamParts): RebalancedHalves => ({
	firstRaw: seam.head + seam.closers + bytes.firstResidue,
	secondRaw: seam.openers + seam.tail + bytes.secondResidue
});

/** The same cut with a boundary space handed to the plain text beside it: a run cannot open or close
 *  against whitespace, and a space's formatting is invisible anyway. */
function assembleSpaceOutside(bytes: SplitBytes, seam: SeamParts): RebalancedHalves | null {
	const leading = seam.openers !== '' && seam.tail.startsWith(' ');
	if (!closesPastSpace(seam) && !leading) return null;
	return {
		firstRaw: firstSpaceOutside(bytes, seam),
		secondRaw:
			(leading ? ' ' + seam.openers + seam.tail.slice(1) : seam.openers + seam.tail) +
			bytes.secondResidue
	};
}

const closesPastSpace = (seam: SeamParts) => seam.closers !== '' && seam.head.endsWith(' ');

/** The first half closed, a space before the cut left outside its closers. */
const firstSpaceOutside = (bytes: SplitBytes, seam: SeamParts) =>
	(closesPastSpace(seam) ? seam.head.slice(0, -1) + seam.closers + ' ' : seam.head + seam.closers) +
	bytes.firstResidue;

/** The cut with a whitespace-only tail dropped: trailing whitespace draws nothing, and live mode
 *  may drop what it never showed (`docs/design/live-mode.md` § 4.5). */
function assembleDroppingTerminalTrivia(
	bytes: SplitBytes,
	seam: SeamParts
): RebalancedHalves | null {
	if (seam.openers !== '' || seam.tail === '' || !isBlankText(seam.tail)) return null;
	return {
		firstRaw: seam.head + seam.closers + bytes.firstResidue,
		secondRaw: bytes.secondResidue,
		droppedTail: seam.tail
	};
}

/** The cut with the reopened runs in their chords' markers, which open after a word character
 *  where `__` can't: the first half closes in its own bytes, past a space before the cut. */
function assembleInChordMarkers(
	bytes: SplitBytes,
	seam: SeamParts,
	chain: readonly CutConstruct[]
): RebalancedHalves | null {
	const right = reopenAfter(bytes.raw, chain, bytes.cut);
	let [openers, tail, at] = ['', '', right.start];
	// Innermost first, the order the closers stand in.
	for (const link of right.reopened) {
		const { opener, closer } = chordSpelling(bytes.raw, link);
		openers = opener + openers;
		tail += bytes.raw.slice(at, link.contentEnd) + closer;
		at = link.end;
	}
	if (openers === seam.openers) return null;
	return {
		firstRaw: firstSpaceOutside(bytes, seam),
		secondRaw: openers + tail + bytes.raw.slice(at, bytes.contentEnd) + bytes.secondResidue
	};
}

// ── Verification ─────────────────────────────────────────────────────────────

interface HalfRead {
	visible: string;
	kinds: Set<AnyInlineKind>;
}

/** A candidate answers every question below, each half read where it is stored, or it is not
 *  written. Exported for the test, which reaches it with candidates no producer here builds. */
export function parsesBack(
	bytes: SplitBytes,
	seam: SeamParts,
	candidate: RebalancedHalves,
	stores: SplitStores
): boolean {
	const { reading } = stores.first;
	const first = proseHalf(candidate.firstRaw, stores.first);
	const second = proseHalf(candidate.secondRaw, stores.second);
	if (first === null || second === null) return false;
	// Each half must be a block a reparse keeps, judged by its bytes: a code span showing one space
	// is still a code span.
	if (readsAsBlankLine(candidate.firstRaw) || readsAsBlankLine(candidate.secondRaw)) return false;
	if (!seam.closed.every((kind) => first.kinds.has(kind))) return false;
	if (!seam.reopened.every((kind) => second.kinds.has(kind))) return false;
	if (stores.behind && !readsAloneBehind(stores.behind, candidate.secondRaw, reading)) return false;
	// The render check below counts characters while CSS collapses a trailing run to nothing, so
	// the "the screen never showed it" rule is tested here rather than taken on trust.
	if (candidate.droppedTail !== undefined && !isBlankText(candidate.droppedTail)) return false;
	const whole = renderedText(
		readInline(bytes.raw, bytes.contentStart, bytes.contentEnd, reading.resolver, reading.grammar),
		bytes.raw,
		CONTENT_VISIBILITY,
		{ grammar: reading.grammar }
	);
	if (!whole.startsWith(first.visible)) return false;
	// A split may consume only the line ending the cut landed on and a dropped tail, which the
	// candidate names rather than the check inferring it.
	const rest = whole.slice(first.visible.length);
	const tail = second.visible + (candidate.droppedTail ?? '');
	return rest === tail || rest === '\n' + tail || rest === '\r\n' + tail;
}

/** Whether `half` shows behind `text` on one line what each shows alone. */
function readsAloneBehind(text: string, half: string, reading: Reading): boolean {
	const shown = (raw: string) =>
		renderedText(
			readInline(raw, 0, raw.length, reading.resolver, reading.grammar),
			raw,
			CONTENT_VISIBILITY,
			{ grammar: reading.grammar }
		);
	const line = trimTrailingLineEnding(half);
	return shown(text + line) === shown(text) + shown(line);
}

/** A half read where `store` keeps it: exactly one prose block, or null. */
function proseHalf(raw: string, store: StoredAs): HalfRead | null {
	const read = readBack(raw, store);
	if (read === null) return null;
	return { visible: shownOf(read, store), kinds: constructKinds(read.inlines) };
}
