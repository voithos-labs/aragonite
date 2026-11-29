// Reaches the inline parser through published entries only, so these helpers judge any
// implementation of it.
import { describe, it, expect } from 'vitest';
import { parseInline, type InlineNode } from '#lib';
import { __resetSchemaRegistriesForTests } from '#lib/schema/registry-reset.js';

// ── Coverage assertions ─────────────────────────────────────────────────────
// Each check runs as plain code and calls `expect` only where it fails: on a flood of tens of
// thousands of nodes, a per-node `expect` costs more than the scan it checks.

export interface MarkerRange {
	start: number;
	end: number;
}

/** Fails at the first piece that does not start where the last ended, or is empty. */
function expectTiled(pieces: Iterable<MarkerRange>, start: number, end: number): void {
	let pos = start;
	for (const piece of pieces) {
		if (piece.start !== pos || piece.end <= piece.start) {
			expect(piece.start).toBe(pos);
			expect(piece.end).toBeGreaterThan(piece.start);
		}
		pos = piece.end;
	}
	expect(pos).toBe(end);
}

export function assertTotalCoverage(nodes: InlineNode[], start: number, end: number): void {
	expectTiled(nodes, start, end);
}

/** Markers plus children must tile the parent's range exactly, in offset order. */
export function assertChildCoverage(parent: InlineNode, markerRanges: MarkerRange[]): void {
	const pieces = [...markerRanges, ...(parent.children ?? [])].sort((a, b) => a.start - b.start);
	expectTiled(pieces, parent.start, parent.end);
}

const FIXED_MARKER_LEN: Partial<Record<InlineNode['kind'], number>> = {
	emphasis: 1,
	strong: 2
};

// Strikethrough runs are 1 or 2 tildes (cmark-gfm), so its width is derived rather than
// fixed, and checked for symmetry to catch a parser that mis-sized one side.
function emphasisMarkerLen(node: InlineNode): number | undefined {
	const fixed = FIXED_MARKER_LEN[node.kind];
	if (fixed !== undefined) return fixed;
	if (node.kind !== 'strikethrough') return undefined;
	const children = node.children ?? [];
	const interiorStart = children.length > 0 ? children[0].start : node.end;
	const interiorEnd = children.length > 0 ? children[children.length - 1].end : node.start;
	const openLen = interiorStart - node.start;
	const closeLen = node.end - interiorEnd;
	if (openLen !== closeLen || (openLen !== 1 && openLen !== 2)) {
		expect(openLen).toBe(closeLen);
		expect(openLen === 1 || openLen === 2).toBe(true);
	}
	return openLen;
}

/** Emphasis-family, link and image nodes tile as leading marker + children + trailing marker;
 *  a link's `](…)` starts where its last child ends, since children cover only the label. */
export function assertConstructCoverage(nodes: InlineNode[]): void {
	for (const node of nodes) {
		const markerLen = emphasisMarkerLen(node);
		if (markerLen !== undefined) {
			assertChildCoverage(node, [
				{ start: node.start, end: node.start + markerLen },
				{ start: node.end - markerLen, end: node.end }
			]);
		} else if (node.kind === 'link' || node.kind === 'image') {
			const leadEnd = node.start + (node.kind === 'image' ? 2 : 1);
			const children = node.children ?? [];
			const trailStart = children.length > 0 ? children[children.length - 1].end : leadEnd;
			assertChildCoverage(node, [
				{ start: node.start, end: leadEnd },
				{ start: trailStart, end: node.end }
			]);
		}
		if (node.children) assertConstructCoverage(node.children);
	}
}

// ── Tree inspection ─────────────────────────────────────────────────────────

export function hasKind(nodes: InlineNode[], kind: InlineNode['kind']): boolean {
	return nodes.some(
		(n) => n.kind === kind || (n.children !== undefined && hasKind(n.children, kind))
	);
}

export function collectKind(nodes: InlineNode[], kind: InlineNode['kind']): InlineNode[] {
	const out: InlineNode[] = [];
	for (const n of nodes) {
		if (n.kind === kind) out.push(n);
		if (n.children) out.push(...collectKind(n.children, kind));
	}
	return out;
}

/** Node tree rendered as an `<em>`/`<strong>`-tagged shape string for exact pins. */
export function shapeOf(nodes: InlineNode[], source: string): string {
	return nodes
		.map((n) => {
			if (n.kind === 'emphasis') return `<em>${shapeOf(n.children ?? [], source)}</em>`;
			if (n.kind === 'strong') return `<strong>${shapeOf(n.children ?? [], source)}</strong>`;
			return source.slice(n.start, n.end);
		})
		.join('');
}

// ── Node builders ───────────────────────────────────────────────────────────

export function textNode(start: number, end: number, text: string): InlineNode {
	return { kind: 'text', start, end, text };
}

export function escapeNode(start: number): InlineNode {
	return { kind: 'escape', start, end: start + 2 };
}

export function hardBreak(start: number, end: number): InlineNode {
	return { kind: 'hardLineBreak', start, end };
}

export function entityNode(start: number, end: number, decoded: string): InlineNode {
	return { kind: 'entityReference', start, end, decoded };
}

export function codeNode(start: number, end: number, text: string): InlineNode {
	return { kind: 'inlineCode', start, end, text };
}

export function autolinkNode(start: number, end: number, url: string): InlineNode {
	return { kind: 'autolink', start, end, url };
}

/** An autolink written inside `<` and `>`. */
export function angleAutolinkNode(start: number, end: number, url: string): InlineNode {
	return { ...autolinkNode(start, end, url), angle: true };
}

export function rawHtmlNode(start: number, end: number): InlineNode {
	return { kind: 'rawHtml', start, end };
}

export function emphasisNode(start: number, end: number, children: InlineNode[]): InlineNode {
	return { kind: 'emphasis', start, end, children };
}

export function strongNode(start: number, end: number, children: InlineNode[]): InlineNode {
	return { kind: 'strong', start, end, children };
}

export function strikethroughNode(start: number, end: number, children: InlineNode[]): InlineNode {
	return { kind: 'strikethrough', start, end, children };
}

export function linkNode(
	start: number,
	end: number,
	children: InlineNode[],
	url: string,
	rest: Pick<InlineNode, 'title' | 'label'> = {}
): InlineNode {
	return { kind: 'link', start, end, children, url, ...rest };
}

export function imageNode(
	start: number,
	end: number,
	children: InlineNode[],
	alt: string,
	url: string,
	rest: Pick<InlineNode, 'title' | 'width' | 'height' | 'label'> = {}
): InlineNode {
	return { kind: 'image', start, end, children, alt, url, ...rest };
}

export function unresolvedRefNode(
	start: number,
	end: number,
	label: string,
	refKind: 'link' | 'image'
): InlineNode {
	return { kind: 'unresolvedReference', start, end, label, refKind };
}

// ── Resolver fixture ────────────────────────────────────────────────────────

export type ResolvedReference = Readonly<{ url: string; title?: string }>;
export type LinkReferenceResolver = (label: string) => ResolvedReference | undefined;

// GFM whitespace (spec 2.1), ASCII only: a no-break space is label content.
const GFM_SPACE = /[ \t\n\v\f\r]+/g;

/** Label matching: trimmed, inner whitespace runs collapsed, Unicode case folded. */
export function normalizeLabel(label: string): string {
	return label
		.replace(GFM_SPACE, ' ')
		.replace(/^ | $/g, '')
		.toLowerCase()
		.toUpperCase()
		.toLowerCase();
}

/** Resolver over a fixed label to reference map, matching labels as GFM does. */
export function resolverOf(entries: Record<string, ResolvedReference>): LinkReferenceResolver {
	const map = new Map(Object.entries(entries).map(([k, v]) => [normalizeLabel(k), v]));
	return (label) => map.get(normalizeLabel(label));
}

// ── Text runs ───────────────────────────────────────────────────────────────

/** Touching text nodes joined at every depth: a parse may split a text run or not. */
export function joinedText(nodes: InlineNode[]): InlineNode[] {
	const out: InlineNode[] = [];
	for (const node of nodes) {
		const prev = out[out.length - 1];
		if (node.kind === 'text' && prev?.kind === 'text' && prev.end === node.start) {
			out[out.length - 1] = { ...prev, end: node.end, text: (prev.text ?? '') + (node.text ?? '') };
		} else {
			out.push(node.children ? { ...node, children: joinedText(node.children) } : node);
		}
	}
	return out;
}

/** The parse, compared with touching text nodes joined. */
export function parsed(...args: Parameters<typeof parseInline>): InlineNode[] {
	return joinedText(parseInline(...args));
}

// ── Case runner ─────────────────────────────────────────────────────────────

/**
 * The empty-registry reading of `raw`: the reference every plugin-handler decline is
 * measured against. Resets first, so a caller can register after taking it.
 */
export function scanClean(raw: string, end = raw.length): InlineNode[] {
	__resetSchemaRegistriesForTests();
	return parsed(raw, 0, end);
}

export type ScanCase = [name: string, raw: string, expected: InlineNode[]];

/** Parses the whole input, asserting coverage plus exact nodes. */
export function describeScanCases(
	family: string,
	cases: ScanCase[],
	resolver?: LinkReferenceResolver
): void {
	describe(family, () => {
		for (const [name, raw, expected] of cases) {
			it(name, () => {
				const nodes = parseInline(raw, 0, raw.length, resolver);
				assertTotalCoverage(nodes, 0, raw.length);
				assertConstructCoverage(nodes);
				expect(joinedText(nodes)).toEqual(joinedText(expected));
			});
		}
	});
}
