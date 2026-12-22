/**
 * Decides a deliberate divergence on the divergence itself, not the input: each class neutralizes
 * its construct on both sides and demands the rest still match, so a real bug standing next to
 * an excused construct is not excused along with it.
 */
import { metadataOf } from '#lib/core/nodes.js';
import { parseFixture } from '#lib/test/harness/fixture-grammar.js';
import type { OutlineLine } from './block-outline';
import type { Divergence } from './differ';
import { mergeAdjacentText, normalEqual, type NormalNode } from './normalize';

export type DivergenceClass =
	'gfm-bare-autolink' | 'image-alt-structure' | 'emphasis-flanking-astral';

/** Named in the unexplained-divergence red so it says what was already ruled out. */
export const NEUTRALIZATIONS_TRIED =
	'bare autolinks folded to text then sized to their delimiter reach, image alts erased, ' +
	'astral-beside-delimiter';

// ── Public API ───────────────────────────────────────────────────────────────

/** The class whose neutralization explained this divergence, or null if none does. */
export function explainDivergence(divergence: Divergence): DivergenceClass | null {
	const ours = foldBareAutolinks(divergence.ours);
	const theirs = mergeAdjacentText(divergence.theirs);
	if (normalEqual(ours, theirs)) return 'gfm-bare-autolink';
	const altFreeOurs = eraseImageAlt(ours);
	const altFreeTheirs = eraseImageAlt(theirs);
	if (normalEqual(altFreeOurs, altFreeTheirs)) return 'image-alt-structure';
	if (isAutolinkReach(divergence, altFreeOurs, altFreeTheirs)) return 'gfm-bare-autolink';
	if (hasAstralBesideDelimiter(divergence.input)) return 'emphasis-flanking-astral';
	return null;
}

// ── Neutralizers ─────────────────────────────────────────────────────────────

/** Reads a bare autolink the way the extension-less reference does: as its own bytes. */
export function foldBareAutolinks(nodes: NormalNode[]): NormalNode[] {
	return mergeAdjacentText(nodes.map(foldNode));
}

/**
 * Erases, rather than reconciles, the alt subtree: ours holds the label's raw source bytes and
 * the reference holds them parsed, and no flattening of either side converges on the other.
 */
export function eraseImageAlt(nodes: NormalNode[]): NormalNode[] {
	return nodes.map((node) => {
		if (node.kind === 'image') return { ...node, children: [] };
		return node.children ? { ...node, children: eraseImageAlt(node.children) } : node;
	});
}

/**
 * A mechanism, not a construct: commonmark.js classifies flanking by UTF-16 unit, so only an
 * astral code point touching a `*`/`_` run can push the two parsers onto different pairings.
 */
export function hasAstralBesideDelimiter(input: string): boolean {
	return /[\u{10000}-\u{10FFFF}][*_]|[*_][\u{10000}-\u{10FFFF}]/u.test(input);
}

// ── The extension's reach ────────────────────────────────────────────────────

/** A bare autolink's URL scanner swallows `*`/`_`, so the reference pairs delimiters ours never
 *  offered; excused only over that autolink's own bytes, and only if they still conserve. */
function isAutolinkReach(
	divergence: Divergence,
	ours: NormalNode[],
	theirs: NormalNode[]
): boolean {
	const reaching = reachingAutolinks(divergence);
	if (reaching.length === 0) return false;
	const [ourWindow, theirWindow] = narrowToDisagreement(ours, theirs);
	const covered = plainText(ourWindow);
	return (
		reaching.some((bytes) => covered.includes(bytes)) &&
		withoutDelimiters(covered) === withoutDelimiters(plainText(theirWindow))
	);
}

/** The source bytes of every bare autolink whose span holds or abuts a `*`/`_`. */
function reachingAutolinks({ input, ours }: Divergence): string[] {
	return bareAutolinks(ours)
		.filter(
			({ span, bytes }) =>
				/[*_]/.test(bytes) || isDelimiter(input[span.start - 1]) || isDelimiter(input[span.end])
		)
		.map(({ bytes }) => bytes);
}

/** The narrowest sub-sequences that still hold every difference. */
function narrowToDisagreement(
	ours: NormalNode[],
	theirs: NormalNode[]
): [NormalNode[], NormalNode[]] {
	let lead = 0;
	while (lead < ours.length && lead < theirs.length && nodeEqual(ours[lead], theirs[lead])) lead++;
	let trail = 0;
	while (
		trail < Math.min(ours.length, theirs.length) - lead &&
		nodeEqual(ours[ours.length - 1 - trail], theirs[theirs.length - 1 - trail])
	) {
		trail++;
	}
	const [ourWindow, theirWindow] = [
		ours.slice(lead, ours.length - trail),
		theirs.slice(lead, theirs.length - trail)
	];
	if (
		ourWindow.length === 1 &&
		theirWindow.length === 1 &&
		sameShell(ourWindow[0], theirWindow[0])
	) {
		return narrowToDisagreement(ourWindow[0].children ?? [], theirWindow[0].children ?? []);
	}
	return [ourWindow, theirWindow];
}

// ── Internal ─────────────────────────────────────────────────────────────────

function foldNode(node: NormalNode): NormalNode {
	if (node.autolinkSpan) return { kind: 'text', text: plainText(node.children ?? []) };
	return node.children ? { ...node, children: node.children.map(foldNode) } : node;
}

function bareAutolinks(
	nodes: NormalNode[]
): Array<{ span: { start: number; end: number }; bytes: string }> {
	return nodes.flatMap((node) =>
		node.autolinkSpan
			? [{ span: node.autolinkSpan, bytes: plainText(node.children ?? []) }]
			: bareAutolinks(node.children ?? [])
	);
}

function isDelimiter(char: string | undefined): boolean {
	return char === '*' || char === '_';
}

function nodeEqual(a: NormalNode, b: NormalNode): boolean {
	return normalEqual([a], [b]);
}

/** Equal but for children, so a shared wrapper can be stepped through. */
function sameShell(a: NormalNode, b: NormalNode): boolean {
	return a.kind === b.kind && a.text === b.text && a.url === b.url && a.title === b.title;
}

function plainText(nodes: NormalNode[]): string {
	return nodes.map((node) => node.text ?? plainText(node.children ?? [])).join('');
}

function withoutDelimiters(text: string): string {
	return text.replace(/[*_]/g, '');
}

// ── Declared outline differences ─────────────────────────────────────────────

/** A deliberate difference from GitHub's reading, with the sentence that allows it. It rewrites
 *  both outlines at their first difference so they agree there, or returns null if it is no
 *  instance of the difference, which leaves whatever else differs to be found. */
export interface OutlineDeclaration {
	name: string;
	allowedBy: string;
	neutralize(outlines: Outlines, at: number): Outlines | null;
}

export interface Outlines {
	ours: OutlineLine[];
	theirs: OutlineLine[];
	/** The document both read, for a declaration that needs a node no outline line draws. */
	input?: string;
}

const PINNED = 'docs/design/syntax-tree.md § Pinned divergences from cmark-gfm';

export const OUTLINE_DECLARATIONS: OutlineDeclaration[] = [
	{
		name: 'wide-gap-item',
		allowedBy: `${PINNED}: "\`-\` followed by five spaces and content"`,
		neutralize({ ours, theirs }, at) {
			const item = enclosing(ours, at, (line) => isWideGapItem(line));
			if (item === null || item === at) return null;
			return { ours: withoutSubtree(ours, item), theirs: withoutSubtree(theirs, item) };
		}
	},
	{
		name: 'bare-marker',
		allowedBy: `${PINNED}: "A bare \`-\` on its own line"`,
		neutralize({ ours, theirs }, at) {
			const paragraph = ours[at]?.node;
			const markerLine = /^[ ]{0,3}(?:[-*+]|\d{1,9}[.)])[ \t]*(?:\r\n|\n|\r|$)/.exec(
				paragraph?.raw ?? ''
			);
			if (paragraph?.kind !== 'paragraph' || !markerLine) return null;
			if (!/^ *list /.test(theirs[at]?.line ?? '') || !isEmptyItem(theirs, at + 1)) return null;
			const listEnds = !theirs[at + 2] || depthOf(theirs[at + 2]) <= depthOf(theirs[at]);
			return {
				ours: markerLine[0] === paragraph.raw ? ours.filter((_, i) => i !== at) : ours,
				theirs: theirs.filter((_, i) => i !== at + 1 && !(listEnds && i === at))
			};
		}
	},
	{
		name: 'lazy-delimiter-row',
		allowedBy: `${PINNED}: "\`> text\`, \`> \\| a \\|\`, then a delimiter row \`\\| - \\|\` with no \`>\`"`,
		neutralize({ ours, theirs }, at) {
			if (ours[at]?.node?.kind !== 'table' || !/^ *paragraph\b/.test(theirs[at]?.line ?? '')) {
				return null;
			}
			const holder = enclosing(
				ours,
				at,
				({ node }) => node?.kind === 'blockquote' || node?.kind === 'listItem'
			);
			if (holder === null || holder === at || !hasLazyDelimiterRow(ours[holder].node)) return null;
			// Both sides keep a bare paragraph: the rows' formats are the paragraph's text on GitHub.
			const paragraph = { line: ours[at].line.replace('table', 'paragraph') };
			const rest = withoutSubtree(ours, at);
			return {
				ours: [...rest.slice(0, at), paragraph, ...rest.slice(at + 1)],
				theirs: theirs.map((line, i) => (i === at ? paragraph : line))
			};
		}
	},
	{
		name: 'header-opening-its-own-block',
		allowedBy: `${PINNED}: "\`text\`, then a header line that opens a block on its own"`,
		neutralize(outlines, at) {
			const p = paragraphAt(outlines, at);
			if (p === null) return null;
			const lines = sourceLines(outlines.ours[p].node!.raw);
			const opens = lines.some(
				(line, i) => i > 0 && OWN_BLOCK_HEADER.test(line) && isDelimiterRow(lines[i + 1] ?? '')
			);
			return opens ? tableReadAsText(outlines, p) : null;
		}
	},
	{
		name: 'pipeless-header',
		allowedBy: `${PINNED}: "A header with no pipe over a one-column delimiter row"`,
		neutralize(outlines, at) {
			const p = paragraphAt(outlines, at);
			if (p === null) return null;
			const lines = sourceLines(outlines.ours[p].node!.raw);
			const pipeless = lines.some(
				(line, i) =>
					!line.replace(/\\\|/g, '').includes('|') &&
					isDelimiterRow(lines[i + 1] ?? '') &&
					/^[ \t]*\|?[ \t]*:?-+:?[ \t]*\|?[ \t]*$/.test(lines[i + 1])
			);
			return pipeless ? tableReadAsText(outlines, p) : null;
		}
	},
	{
		name: 'definition-above-table',
		allowedBy: `${PINNED}: "A link definition right above a table, or a definition's title running over one"`,
		neutralize({ ours, theirs, input }, at) {
			const isParagraph = (i: number) => /^ *paragraph\b/.test(theirs[i]?.line ?? '');
			// Their definition text may match a paragraph of ours, which moves the difference down.
			const p =
				isParagraph(at) && isTable(theirs[at + 1])
					? at
					: isTable(theirs[at]) && isParagraph(at - 1)
						? at - 1
						: -1;
			if (p === -1) return null;
			const above =
				p === at &&
				ours[at]?.previous?.kind === 'linkReferenceDefinition' &&
				ours[at].node?.kind === 'table';
			if (!above && !definitionTitleOverTable(input ?? '')) return null;
			const kept = above ? theirs : withoutSubtree(theirs, p + 1).filter((_, i) => i !== p + 1);
			return { ours, theirs: kept.filter((_, i) => i !== p), input };
		}
	},
	{
		name: 'blank-split-list',
		allowedBy: `${PINNED}: "\`- a\`, blank line, \`- b\`"`,
		neutralize({ ours, theirs }, at) {
			const list = ours[at]?.node;
			if (list?.kind !== 'list' || !ours[at].blankBefore) return null;
			const before = previousSibling(ours, at);
			if (before === null || markerFamily(ours[before].node) !== markerFamily(list)) return null;
			return { ours: ours.filter((_, i) => i !== at), theirs };
		}
	}
];

/** Rewrites both outlines past every declared difference it meets, first difference first. */
export function explainOutlines(outlines: Outlines): {
	declared: string[];
	outlines: Outlines;
	at: number;
} {
	const declared: string[] = [];
	let current = outlines;
	for (;;) {
		const at = firstDifference(current);
		if (at === -1) return { declared, outlines: current, at };
		const size = current.ours.length + current.theirs.length;
		// Each rewrite drops lines, so the loop ends even when a declaration matches without effect.
		const step = OUTLINE_DECLARATIONS.map((declaration) => ({
			declaration,
			rewritten: declaration.neutralize(current, at)
		})).find(
			({ rewritten }) =>
				rewritten !== null && rewritten.ours.length + rewritten.theirs.length < size
		);
		if (!step?.rewritten) return { declared, outlines: current, at };
		declared.push(step.declaration.name);
		current = { ...step.rewritten, input: current.input };
	}
}

/** The first line at which the outlines differ, or -1 when they agree. */
export function firstDifference({ ours, theirs }: Outlines): number {
	const length = Math.max(ours.length, theirs.length);
	for (let i = 0; i < length; i++) if (ours[i]?.line !== theirs[i]?.line) return i;
	return -1;
}

export function depthOf(entry: OutlineLine): number {
	return entry.line.length - entry.line.trimStart().length;
}

/** The nearest of `at`'s line and its ancestors that satisfies `test`. */
export function enclosing(
	lines: OutlineLine[],
	at: number,
	test: (line: OutlineLine) => boolean
): number | null {
	let depth = lines[at] ? depthOf(lines[at]) : Infinity;
	for (let i = Math.min(at, lines.length - 1); i >= 0; i--) {
		const lineDepth = depthOf(lines[i]);
		if (i !== at && lineDepth >= depth) continue;
		depth = lineDepth;
		if (test(lines[i])) return i;
	}
	return null;
}

function previousSibling(lines: OutlineLine[], at: number): number | null {
	const depth = depthOf(lines[at]);
	for (let i = at - 1; i >= 0; i--) {
		const lineDepth = depthOf(lines[i]);
		if (lineDepth === depth) return i;
		if (lineDepth < depth) return null;
	}
	return null;
}

/** A header line that opens a block read alone: indented code, an ordered item, a definition. */
const OWN_BLOCK_HEADER = /^(?: {4}|\t|[ ]{0,3}(?:\d{1,9}[.)][ \t]|\[[^\]]+\]:))[^\r\n]*\|/;

function sourceLines(raw: string): string[] {
	return raw.split(/\r\n|\n|\r/);
}

function isDelimiterRow(line: string): boolean {
	return DELIMITER_ROW.test(line) && /[|:]/.test(line);
}

function isTable(entry: OutlineLine | undefined): boolean {
	return /^ *table$/.test(entry?.line ?? '');
}

/** Their paragraph-then-table, or table, at `at` becomes one bare paragraph, as ours is. */
/** The paragraph a table may have been read into: at the difference, or just above it when ours
 *  ends there and theirs goes on into the table. */
function paragraphAt({ ours, theirs }: Outlines, at: number): number | null {
	if (ours[at]?.node?.kind === 'paragraph') return at;
	if (ours[at - 1]?.node?.kind === 'paragraph' && isTable(theirs[at])) return at - 1;
	return null;
}

/** Whether a definition's title runs over a delimiter row, which no outline line shows. */
function definitionTitleOverTable(input: string): boolean {
	const pending = [...parseFixture(input).children];
	for (let node = pending.pop(); node; node = pending.pop()) {
		if (node.kind === 'linkReferenceDefinition' && sourceLines(node.raw).some(isDelimiterRow)) {
			return true;
		}
		pending.push(...(node.children ?? []));
	}
	return false;
}

function tableReadAsText({ ours, theirs, input }: Outlines, at: number): Outlines | null {
	const bare = (entry: OutlineLine) => ({ line: entry.line.replace(/:.*$/, '') });
	const start = isTable(theirs[at]) ? at : isTable(theirs[at + 1]) ? at + 1 : -1;
	if (start === -1 || !/^ *paragraph\b/.test(ours[at].line)) return null;
	const kept = withoutSubtree(theirs, start).filter((_, i) => i !== start && i !== at);
	return {
		ours: ours.map((entry, i) => (i === at ? bare(entry) : entry)),
		theirs: [...kept.slice(0, at), { line: ours[at].line.replace(/:.*$/, '') }, ...kept.slice(at)],
		input
	};
}

const DELIMITER_ROW = /^( *)\|? *:?-+:? *(?:\| *:?-+:? *)*\|? *(?:\r\n|\n|\r|$)/;

/** A delimiter row its container reads lazily: no quote marker, or short of the item's indent. */
function hasLazyDelimiterRow(node: OutlineLine['node']): boolean {
	const lines = (node?.raw ?? '').split(/\r\n|\n|\r/).slice(1);
	const indent = node?.kind === 'listItem' ? metadataOf(node, 'listItem').marker.length : 0;
	return lines.some((line) => {
		const row = DELIMITER_ROW.exec(line);
		return row !== null && line.includes('|') && row[1].length < Math.max(indent, 1);
	});
}

function isEmptyItem(lines: OutlineLine[], at: number): boolean {
	if (lines[at]?.line.trim() !== 'item') return false;
	return !lines[at + 1] || depthOf(lines[at + 1]) <= depthOf(lines[at]);
}

function withoutSubtree(lines: OutlineLine[], at: number): OutlineLine[] {
	const depth = depthOf(lines[at]);
	let end = at + 1;
	while (end < lines.length && depthOf(lines[end]) > depth) end++;
	return [...lines.slice(0, at + 1), ...lines.slice(end)];
}

/** A list's marker family: its bullet character or its ordered delimiter. */
function markerFamily(list: OutlineLine['node']): string | undefined {
	const marker = (list?.children?.[0]?.metadata as { marker?: string } | undefined)?.marker;
	return marker?.trim().slice(-1);
}

/** An item whose marker is followed by five or more columns and then content (GFM §5.2 reads
 *  the content as indented code). */
export function isWideGapItem({ node }: OutlineLine): boolean {
	if (node?.kind !== 'listItem') return false;
	const match = /^([ ]{0,3}(?:[-*+]|\d{1,9}[.)]))([ \t]+)[^ \t\r\n]/.exec(node.raw);
	if (!match) return false;
	let column = match[1].length;
	for (const char of match[2]) column = char === '\t' ? column + 4 - (column % 4) : column + 1;
	return column - match[1].length >= 5;
}
