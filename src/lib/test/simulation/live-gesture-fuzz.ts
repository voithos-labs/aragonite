/**
 * The live-mode gesture fuzzer: a seeded stream of typing and destructive gestures at hidden-edge
 * positions, each checked against what live-mode.md § 2 allows. Every check runs per gesture and,
 * where the byte-literal edit already differs, compares live against a second run of the same
 * gesture with live mode off.
 */

import fc from 'fast-check';
import { makeRng, type Rng } from '#lib/e2e/simulation/rng.js';
import type { CstNode, Document } from '#lib/core/nodes.js';
import type { EdgeAffinity } from '#lib/caret/edge-affinity.js';
import { serialize } from '#lib/core/serializer.js';
import { getContentRange } from '#lib/core/inline/index.js';
import { trimTrailingLineEnding } from '#lib/core/lines.js';
import { describeShapeDivergence } from '#lib/core/shape-divergence.js';
import { initDocument } from '#lib/components/editor-root/document-swap.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { resolveDelimiterAutoPair } from '#lib/components/blocks/text/delimiter-autopair.js';
import { fixtureReading, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import {
	isSubsequence,
	keepsEveryByte,
	marksWithin,
	type MarkedChar
} from '#lib/test/harness/live-oracles.js';
import { listInlineMarks } from '#lib/schema/inline-construct-policy.js';
import { documentByteMap } from '#lib/tree-operations/container-offsets.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { arbLiveDoc } from '#lib/test/invariants/arbitraries/index.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import {
	documentContentText,
	documentMarkedChars,
	hiddenEdgeOffsets,
	normalizeScreen,
	unkeptSeats,
	unpaintedResidue
} from './live-screen-reading';
import {
	applyGesture,
	drawnMark,
	drawnOffset,
	drawsMidScalar,
	drawnWholeText,
	gestureTargets,
	resetSurfaces,
	scalarInteriors,
	startsUnderListMarker,
	type Applied,
	type Gesture,
	type GestureKind
} from './live-gesture-seams';

/** The drawn construct's delimiter bytes plus `_`, the other emphasis spelling no policy row names,
 *  so stripping covers whichever spelling the author wrote. */
function markAlphabet(entry: ReturnType<typeof drawnMark>): Set<string> {
	const chars = new Set(entry.mark.markerBytes);
	if (chars.has('*')) chars.add('_');
	return chars;
}

// ── What a run reports ───────────────────────────────────────────────────────

/** `seam`: live mode failed a check the run with live mode off passed, a defect the sweep fails on.
 *  `ambiguous`: both runs failed it, from markdown re-pairing or the fallback § 4.4 allows. */
export type ViolationCategory = 'seam' | 'ambiguous';

export interface Violation {
	oracle: string;
	category: ViolationCategory;
	report: string;
}

export interface FuzzStats {
	docs: number;
	gestures: number;
	applied: number;
	claimed: number;
	rewrote: Record<GestureKind, number>;
	/** Join rewrites that started in a list item's first block, where the marker stands in front. */
	rewroteUnderListMarker: number;
	/** Join rewrites that showed a kept character in fewer marks than it had: the fallback that drops
	 *  a run no spelling can close (G1.91). */
	marksDropped: number;
	/** Gestures whose drawn offset landed inside a surrogate pair, per kind. */
	midScalar: Record<GestureKind, number>;
	violations: Violation[];
}

export interface FuzzOptions {
	seed: number;
	docs: number;
	steps: number;
}

// ── The draw ─────────────────────────────────────────────────────────────────

const KIND_WEIGHTS: { value: GestureKind; weight: number }[] = [
	{ value: 'type', weight: 3 },
	{ value: 'type-in-container', weight: 2 },
	{ value: 'blank-in-container', weight: 2 },
	{ value: 'backspace', weight: 3 },
	{ value: 'delete', weight: 2 },
	{ value: 'enter', weight: 2 },
	{ value: 'range-delete', weight: 3 },
	{ value: 'type-over', weight: 2 },
	{ value: 'format-toggle', weight: 2 },
	{ value: 'cross-format-toggle', weight: 2 },
	{ value: 'word-delete', weight: 2 }
];

const INERT_CHARS = ['a', 'Z', '1', ' ', '.', '汉', '😀'];

/** Bytes that open a block. No registry lists them, unlike the inline delimiters
 *  {@link typedVocabulary} reads. */
const BLOCK_MINTING_CHARS = ['|', '#', '>', ':'];

/** Read from the mark table, so a delimiter registered later is typed too. */
function typedVocabulary(): string[] {
	const heads = new Set(listInlineMarks().map(({ mark }) => mark.markerBytes[0]));
	return [...INERT_CHARS, ...BLOCK_MINTING_CHARS, ...heads];
}

const AFFINITIES: (EdgeAffinity | null)[] = ['outside', null];

/** Both toggle gestures answer to the same two checks: one block's span, or a range of blocks. */
const isFormatToggle = (kind: GestureKind): boolean =>
	kind === 'format-toggle' || kind === 'cross-format-toggle';

/** Biased toward hidden edges, because an even draw meets a zero-width run only by accident. The
 *  same goes for the inside of a surrogate pair, two units wide in a mostly ASCII document. */
function drawOffset(rng: Rng, node: CstNode | undefined): number {
	if (!node) return 0;
	const { start, end } = getContentRange(node);
	const edges = hiddenEdgeOffsets(node);
	if (edges.length > 0 && rng.chance(0.7)) return rng.pick(edges) - start;
	const interiors = scalarInteriors(node.raw, start, end);
	if (interiors.length > 0 && rng.chance(0.5)) return rng.pick(interiors) - start;
	return rng.int(0, Math.max(1, end - start + 1));
}

function drawGesture(rng: Rng, doc: Document): Gesture {
	const kind = rng.weightedPick(KIND_WEIGHTS);
	const targets = gestureTargets(doc, kind);
	const leaf = rng.int(0, Math.max(1, targets.length));
	const endLeaf = rng.int(0, Math.max(1, targets.length));
	return {
		kind,
		leaf,
		endLeaf,
		offset: drawOffset(rng, targets[leaf]?.node),
		endOffset: drawOffset(rng, targets[endLeaf]?.node),
		char: rng.pick(typedVocabulary()),
		affinity: rng.pick(AFFINITIES),
		// Read from the table, so a mark registered later is drawn too.
		mark: rng.int(0, listInlineMarks().length)
	};
}

// ── The checks ───────────────────────────────────────────────────────────────

/** The screen shows what the gesture claimed, read as the content behind every marker: a block's
 *  markers stop painting once content arrives, which a screen diff would call bytes lost. */
function screenClaimHolds(gesture: Gesture, before: string, after: string, typed: string): boolean {
	if (gesture.kind === 'type') return insertsSomewhere(before, after, typed);
	// A two-step gesture has no single-glyph change to claim: its first write adds a sibling before
	// the drawn one lands. The shape, round-trip and dev-warning checks judge it instead.
	if (gesture.kind === 'type-in-container' || gesture.kind === 'blank-in-container') return true;
	if (gesture.kind === 'enter') return insertsSomewhere(before, after, '\n');
	// A toggle changes formatting and nothing else, so its claim is the strictest of the family:
	// equality, not containment.
	if (isFormatToggle(gesture.kind)) {
		return normalizeScreen(after) === normalizeScreen(before);
	}
	const target = normalizeScreen(after);
	if (gesture.kind === 'type-over') {
		// The typed run may also have collapsed against a line end, so its absence is a candidate too.
		return removals(target, gesture.char).some((rest) =>
			isSubsequence(rest, normalizeScreen(before))
		);
	}
	return isSubsequence(target, normalizeScreen(before));
}

/** Whether `after` reads as `before` with `inserted` added at one position, once both are read the
 *  way the screen paints them: inserting into trailing whitespace changes no glyph at all. */
function insertsSomewhere(before: string, after: string, inserted: string): boolean {
	const target = normalizeScreen(after);
	for (let at = 0; at <= before.length; at++) {
		if (normalizeScreen(before.slice(0, at) + inserted + before.slice(at)) === target) return true;
	}
	return false;
}

const removals = (text: string, run: string): string[] => [
	text,
	...[...text.matchAll(new RegExp(escapeRegExp(run), 'g'))].map(
		(m) => text.slice(0, m.index) + text.slice(m.index + run.length)
	)
];

const escapeRegExp = (run: string): string => run.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Delimiter bytes a construct can paint. `_` stays out: underscore emphasis only pairs at a word
 *  boundary, so a byte against `__x__` kills the pair from either side whatever live mode does. */
const delimitersOnScreen = (text: string): number => (text.match(/[*~`<>[\]]/g) ?? []).length;

/** What the gesture asked to appear on screen, which the delimiter check has to allow it. */
const typedRun = (gesture: Gesture): string =>
	gesture.kind === 'type' || gesture.kind === 'type-over' ? gesture.char : '';

/** What a typed key wrote, as the delimiter auto-pair answers it (G4.65): nothing where it steps
 *  past a closer, the key with its partner where it pairs, else the key alone. */
function writtenRun(gesture: Gesture, origin: { bytes: string; doc: Document }, after: string) {
	const key = typedRun(gesture);
	if (gesture.kind !== 'type') return key;
	const inserted = insertedRun(origin.bytes, after);
	if (inserted === null) return key;
	if (inserted.run === '' && stepsOverSomewhere(origin.doc, gesture)) return '';
	// One press pairs as two bytes; a press after a lone run of the key grows it into a pair of two.
	const pairs =
		inserted.run === key.repeat(2)
			? autoPair('', { start: 0, end: 0 }, 0, key) === 'write'
			: inserted.run === key.repeat(3) &&
				origin.bytes[inserted.at - 1] === key &&
				autoPair(key, { start: 0, end: 1 }, 1, key) === 'write';
	return pairs ? inserted.run : key;
}

const autoPair = (text: string, content: { start: number; end: number }, at: number, key: string) =>
	resolveDelimiterAutoPair(text, content, at, key, fixtureReading(), { ownPair: null })?.kind;

/** Whether the typed key steps past a closer at some offset of the leaf it was typed in. */
function stepsOverSomewhere(doc: Document, gesture: Gesture): boolean {
	const targets = gestureTargets(doc, gesture.kind);
	const node = targets[gesture.leaf % Math.max(1, targets.length)]?.node;
	if (!node) return false;
	const content = getContentRange(node);
	const text = trimTrailingLineEnding(node.raw);
	for (let at = content.start; at <= content.end; at++) {
		if (autoPair(text, content, at, gesture.char) === 'step-over') return true;
	}
	return false;
}

/** The run `after` adds to `before` at one place and where it starts, or null where it also
 *  removed something. */
function insertedRun(before: string, after: string): { at: number; run: string } | null {
	let head = 0;
	while (head < before.length && before[head] === after[head]) head++;
	let tail = 0;
	while (
		tail < before.length - head &&
		before[before.length - 1 - tail] === after[after.length - 1 - tail]
	) {
		tail++;
	}
	return head + tail === before.length
		? { at: head, run: after.slice(head, after.length - tail) }
		: null;
}

/** How many delimiter bytes now meet where a press cut: an emptied run's own pair, which live
 *  leaves showing (live-mode.md § 4.4). Zero for any other gesture. */
function emptiedPairAt(gesture: Gesture, before: string, after: string): number {
	if (gesture.kind !== 'backspace' && gesture.kind !== 'delete') return 0;
	const at = insertedRun(after, before)?.at;
	if (at === undefined) return 0;
	let start = at;
	let end = at;
	while (start > 0 && PAIR_BYTE.test(after[start - 1])) start--;
	while (end < after.length && PAIR_BYTE.test(after[end])) end++;
	return start < at && end > at ? end - start : 0;
}

const PAIR_BYTE = /[*_~`=]/;

/** Whether `after` is `before` less what a press took, plus an emptied run's pair of at most
 *  `pair` delimiter bytes somewhere on screen. */
function showsTakenPlusPair(before: string, after: string, pair: number): boolean {
	const target = normalizeScreen(after);
	for (let n = pair; n >= 2; n--) {
		for (let at = 0; at + n <= target.length; at++) {
			if (![...target.slice(at, at + n)].every((c) => PAIR_BYTE.test(c))) continue;
			const rest = target.slice(0, at) + target.slice(at + n);
			if (isSubsequence(rest, normalizeScreen(before))) return true;
		}
	}
	return false;
}

/** A typed `>` at a block's start opens a quote, so its byte draws as the quote's bar instead of a
 *  glyph: every glyph stays and the block shape is what changed. */
function opensBlock(
	gesture: Gesture,
	before: { doc: Document; screen: string },
	after: { doc: Document; screen: string }
): boolean {
	return (
		gesture.kind === 'type' &&
		BLOCK_MINTING_CHARS.includes(gesture.char) &&
		glyphs(after.screen) === glyphs(before.screen) &&
		blockShape(after.doc) !== blockShape(before.doc)
	);
}

/** A key written once against a run of its own character, at an offset of the caret's screen
 *  position where none keeps the screen and the block's kind: live-mode.md § 4.2 lets that stand. */
function fallsBackLiterally(
	gesture: Gesture,
	origin: { bytes: string; doc: Document },
	after: string
): boolean {
	const inserted = insertedRun(origin.bytes, after);
	if (gesture.kind !== 'type' || inserted?.run !== gesture.char) return false;
	const key = gesture.char;
	if (after[inserted.at - 1] !== key && after[inserted.at + 1] !== key) return false;
	const targets = gestureTargets(origin.doc, gesture.kind);
	const leaf = targets[gesture.leaf % Math.max(1, targets.length)];
	if (!leaf) return false;
	const map = documentByteMap(measured(origin.doc));
	const seats = unkeptSeats(leaf.node, drawnOffset(leaf.node, gesture, gesture.offset), key);
	return seats.some((seat) => {
		const at = map.byteOf(leaf.path, seat);
		return at !== null && after === origin.bytes.slice(0, at) + key + origin.bytes.slice(at);
	});
}

/** A line's leading spaces join the quote marker the `>` opens, so only the glyphs compare. */
const glyphs = (screen: string): string => normalizeScreen(screen).replace(/^[ \t]+/gm, '');

const blockShape = (holder: Document | CstNode): string =>
	(holder.children ?? [])
		.map((child) => (child.children ? `${child.kind}(${blockShape(child)})` : child.kind))
		.join(',');

/** The first place the tree parts from the one the editor opens its own bytes to, where an emptied
 *  document or container holds the empty paragraph a reload gives it (G1.44). */
const reloadDivergence = (doc: Document): string | null =>
	describeShapeDivergence(doc, initDocument(serialize(doc), defaultGrammarView).doc);

/** What live-mode.md § 2 allows over bytes, per gesture family. The range gestures cut the same
 *  span in both runs, so there the run with live mode off is the upper bound. */
function bytesConserved(
	gesture: Gesture,
	before: string,
	live: string,
	literal: string,
	whole: CstNode | null
): boolean {
	if (gesture.kind === 'type') return isSubsequence(inked(before), inked(live));
	if (gesture.kind === 'enter') return keepsEveryByte(before, live);
	if (gesture.kind === 'backspace' || gesture.kind === 'delete') {
		return withoutOneFenceLine(live).some((bytes) => isSubsequence(inked(bytes), inked(before)));
	}
	// One toggle may strip, move and add its construct's delimiters at once, so the check is exact:
	// outside those delimiter characters, live matches before byte for byte.
	if (isFormatToggle(gesture.kind)) {
		const alphabet = markAlphabet(drawnMark(gesture));
		const scrub = (bytes: string) => [...inked(bytes)].filter((ch) => !alphabet.has(ch)).join('');
		return scrub(live) === scrub(before);
	}
	// A whole text deleted, or typed over with a space, leaves a paragraph: its block's markers go.
	const markersGo =
		whole !== null &&
		!/^\S/.test(typedRun(gesture)) &&
		dropsOneRun(unformatted(literal), unformatted(live), unformatted(outsideText(whole)));

	// A join closes, reopens or drops delimiter runs and nothing else, a branch with no sound rewrite
	// writes nothing, and a whole text emptied leaves only what was typed (live-mode.md § 4.5).
	return (
		live === before ||
		unformatted(live) === unformatted(literal) ||
		inked(live) === inked(typedRun(gesture)) ||
		markersGo
	);
}

/** `bytes`, and `bytes` less each one fence line: a delete that leaves a fence opener gets the
 *  closer the fence's write rule adds (G1.143). */
function withoutOneFenceLine(bytes: string): string[] {
	const fenceLine = /^[ \t]*(?:>[ \t]*)*(?:`{3,}|~{3,})[ \t]*\r?(?:\n|$)/gm;
	return [
		bytes,
		...[...bytes.matchAll(fenceLine)].map(
			(m) => bytes.slice(0, m.index) + bytes.slice(m.index + m[0].length)
		)
	];
}

/** A block's bytes around its text: a heading's `#` runs, a setext underline. */
function outsideText(node: CstNode): string {
	const { start, end } = getContentRange(node);
	return node.raw.slice(0, start) + node.raw.slice(end);
}

/** Whether taking one copy of `run` out of `longer` leaves `shorter`. */
function dropsOneRun(longer: string, shorter: string, run: string): boolean {
	if (run === '') return longer === shorter;
	for (let at = longer.indexOf(run); at >= 0; at = longer.indexOf(run, at + 1)) {
		if (longer.slice(0, at) + longer.slice(at + run.length) === shorter) return true;
	}
	return false;
}

/** Bytes less what a join may write or drop: delimiter runs, a link's destination (a closed link
 *  writes it again), and a quote line holding nothing else, which a join may merge or drop. */
const unformatted = (bytes: string): string =>
	bytes
		.split('\n')
		.map((line) => (formatless(line.replace(QUOTE_MARKERS, '')) === '' ? '' : formatless(line)))
		.join('');

const QUOTE_MARKERS = /^[ \t]*(?:>[ \t]*)+/;

const formatless = (line: string): string =>
	inked(line)
		.replace(/\]\([^)]*\)/g, '')
		.replace(/[*_~`[\]]/g, '');

/** Whether every character `after` shows was shown `before`, in order and in the same marks, the
 *  typed run aside: `fewer` where some show in fewer marks only. */
function keptMarks(
	before: readonly MarkedChar[],
	after: readonly MarkedChar[],
	typed: string
): 'same' | 'fewer' | 'other' {
	// Code units, as the marked characters are. A typed character may also match one shown later,
	// so each count of spares used keeps its own earliest reach rather than matching greedily.
	const spare = typed.replace(/\s/g, '').length;
	const matches = (fits: (a: MarkedChar, b: MarkedChar) => boolean): boolean => {
		let reach = Array.from({ length: spare + 1 }, (_, used) => (used === 0 ? 0 : Infinity));
		for (const char of after) {
			reach = reach.map((at, used) => {
				const found =
					at === Infinity ? -1 : before.findIndex((was, i) => i >= at && fits(char, was));
				const matched = found >= 0 ? found + 1 : Infinity;
				return Math.min(matched, used > 0 ? reach[used - 1] : Infinity);
			});
		}
		return reach.some((at) => at !== Infinity);
	};
	if (matches((a, b) => a.char === b.char && a.marks === b.marks)) return 'same';
	return matches((a, b) => a.char === b.char && marksWithin(a.marks, b.marks)) ? 'fewer' : 'other';
}

/** Whitespace out, since structural edits add, drop and reorder line endings by design. The cost:
 *  a dropped mid-line space goes unseen, except by `enter` through `keepsEveryByte`. */
const inked = (bytes: string): string => bytes.replace(/\s+/g, '');

// ── The run ──────────────────────────────────────────────────────────────────

/** The gestures whose cleanup is a join, read back where the joined bytes are stored. */
const JOINS = new Set<GestureKind>(['range-delete', 'type-over', 'word-delete']);

/** Read from the weight table, so a gesture added there is counted as soon as it is drawn. */
const perKind = (): Record<GestureKind, number> =>
	Object.fromEntries(KIND_WEIGHTS.map(({ value }) => [value, 0])) as Record<GestureKind, number>;

export async function fuzzLiveGestures(options: FuzzOptions): Promise<FuzzStats> {
	const sources = fc.sample(arbLiveDoc, { numRuns: options.docs, seed: options.seed });
	const stats: FuzzStats = {
		docs: sources.length,
		gestures: 0,
		applied: 0,
		claimed: 0,
		rewrote: perKind(),
		rewroteUnderListMarker: 0,
		marksDropped: 0,
		midScalar: perKind(),
		violations: []
	};
	for (const [index, source] of sources.entries()) {
		const rng = makeRng(options.seed + index * 7919);
		let current = source;
		for (let step = 0; step < options.steps; step++) {
			const before = parse(current);
			const gesture = drawGesture(rng, before);
			stats.gestures++;
			if (drawsMidScalar(before, gesture)) stats.midScalar[gesture.kind]++;
			resetSurfaces();
			const live = await applyGesture(current, gesture, 'live');
			const liveWarns = takeDevWarns();
			resetSurfaces();
			const literal = await applyGesture(current, gesture, undefined);
			const literalWarns = takeDevWarns();
			resetSurfaces();
			if (!live || !literal) continue;
			stats.applied++;
			if (live.claimed) stats.claimed++;
			if (live.bytes !== literal.bytes) {
				stats.rewrote[gesture.kind]++;
				if (JOINS.has(gesture.kind) && startsUnderListMarker(before, gesture)) {
					stats.rewroteUnderListMarker++;
				}
			}
			const found = judgeGesture(gesture, { bytes: current, doc: before }, live, literal);
			if (found.some((v) => v.oracle === 'marks-dropped')) stats.marksDropped++;
			// A dev-mode warning is a finding. An `invariant:` one should fire in neither run,
			// so the run with live mode off excuses only the other warnings.
			if (liveWarns.length > 0) {
				const guarded = liveWarns.some((w) => w.tag.startsWith('invariant:'));
				found.push({
					oracle: 'dev-warn',
					category: guarded || liveWarns.length > literalWarns.length ? 'seam' : 'ambiguous',
					report:
						`${liveWarns.map((w) => `${w.tag} ${w.message}`).join(' | ')}\n` +
						`  ${describeGesture(gesture)}\n` +
						`  before ${JSON.stringify(current)}\n  live   ${JSON.stringify(live.bytes)}`
				});
			}
			for (const violation of found) {
				stats.violations.push({
					...violation,
					report: `seed ${options.seed} doc ${index} step ${step}: ${violation.report}`
				});
			}
			current = live.bytes;
		}
	}
	return stats;
}

/** Every field a replay needs, so a report can be pinned as it stands. */
const describeGesture = (gesture: Gesture): string =>
	`gesture ${gesture.kind} leaf ${gesture.leaf}@${gesture.offset} to ` +
	`${gesture.endLeaf}@${gesture.endOffset} mark ${gesture.mark} ` +
	`char ${JSON.stringify(gesture.char)} affinity ${gesture.affinity}`;

/** Every violation one applied gesture reports; exported so a pin can replay one draw's result. */
export function judgeGesture(
	gesture: Gesture,
	origin: { bytes: string; doc: Document },
	live: Applied,
	literal: Applied
): Violation[] {
	const before = origin.bytes;
	const out: Violation[] = [];
	const say = (oracle: string, category: ViolationCategory, detail: string) =>
		out.push({
			oracle,
			category,
			report:
				`${oracle} — ${detail}\n  ${describeGesture(gesture)}\n` +
				`  before  ${JSON.stringify(before)}\n  live    ${JSON.stringify(live.bytes)}\n` +
				`  literal ${JSON.stringify(literal.bytes)}`
		});

	const liveShape = reloadDivergence(live.doc);
	if (liveShape && reloadDivergence(literal.doc) === null) say('shape', 'seam', liveShape);
	const roundTrips = (bytes: string) => serialize(parse(bytes)) === bytes;
	if (!roundTrips(live.bytes) && roundTrips(literal.bytes)) {
		say('round-trip', 'seam', 'live bytes do not reparse to themselves');
	}
	// Half a character is the one absolute check: nothing restores it, so the run with live mode
	// off excuses nothing. Held against the input, since only an ill-formed draw could supply one.
	if (!live.bytes.isWellFormed() && before.isWellFormed()) {
		const alsoLiteral = !literal.bytes.isWellFormed();
		say('well-formed', 'seam', `${alsoLiteral ? 'both arms' : 'live'} minted a lone surrogate`);
	}

	const start = origin.doc;
	const screenBefore = documentContentText(start);
	const liveScreen = documentContentText(live.doc);
	const literalScreen = documentContentText(literal.doc);
	const liveTyped = writtenRun(gesture, origin, live.bytes);
	const claimHolds = (doc: Document, screen: string, typed: string) =>
		screenClaimHolds(gesture, screenBefore, screen, typed) ||
		opensBlock(gesture, { doc: start, screen: screenBefore }, { doc, screen });
	const literalHolds = claimHolds(
		literal.doc,
		literalScreen,
		writtenRun(gesture, origin, literal.bytes)
	);

	const literalFallback = fallsBackLiterally(gesture, origin, live.bytes);
	const pair = emptiedPairAt(gesture, before, live.bytes);
	if (
		!literalFallback &&
		!claimHolds(live.doc, liveScreen, liveTyped) &&
		!showsTakenPlusPair(screenBefore, liveScreen, pair)
	) {
		say(
			'screen',
			literalHolds ? 'seam' : 'ambiguous',
			`screen went ${JSON.stringify(screenBefore)} → ${JSON.stringify(liveScreen)}`
		);
	}
	// A rewrite may never show more delimiters than the document showed, the typed ones and an
	// emptied run's own pair (§ 4.2, § 4.4), measured before, as a literal edit can hide runs.
	const shown = delimitersOnScreen(liveScreen) - delimitersOnScreen(liveTyped);
	if (
		!literalFallback &&
		live.bytes !== before &&
		shown > delimitersOnScreen(screenBefore) + pair
	) {
		const alsoLiteral = delimitersOnScreen(literalScreen) >= shown;
		say(
			'delimiters',
			alsoLiteral ? 'ambiguous' : 'seam',
			`live shows ${JSON.stringify(liveScreen)} for ${JSON.stringify(screenBefore)}`
		);
	}

	const whole = JOINS.has(gesture.kind) ? drawnWholeText(start, gesture) : null;
	if (!bytesConserved(gesture, before, live.bytes, literal.bytes, whole)) {
		say('bytes', 'seam', 'live wrote bytes its gesture family may not write');
	}
	// G1.91: a join that rewrote shows each character it kept in the marks it had.
	if (JOINS.has(gesture.kind) && live.bytes !== literal.bytes) {
		const kept = keptMarks(
			documentMarkedChars(start),
			documentMarkedChars(live.doc),
			typedRun(gesture)
		);
		if (kept === 'fewer') say('marks-dropped', 'ambiguous', 'a kept character lost a mark');
		if (kept === 'other') say('marks', 'seam', 'a kept character gained or changed a mark');
	}
	// Live may never write a delimiter pair enclosing nothing (live-mode.md § 4.1). Compared with
	// the start, so a literal run that destroyed an existing pair doesn't make live look guilty.
	const liveResidue = unpaintedResidue(live.doc);
	if (liveResidue > unpaintedResidue(start)) {
		// And against the other run: residue the byte-literal edit leaves too is not live's doing.
		const minted = liveResidue > unpaintedResidue(literal.doc);
		say('residue', minted ? 'seam' : 'ambiguous', 'live minted a delimiter pair enclosing nothing');
	}
	return out;
}
