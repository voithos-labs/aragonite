// Every position the caret-reachable order hands out is a leaf a mounted caret can sit in: no
// ancestor is a collapsed container holding it in its hidden body. The generator mixes quotes,
// nested lists, tables and open or closed details nested in each other, empty leaves and
// summary-only details, non-ASCII text and both line endings; with every details open, the caret
// order equals the coverage order.
import { describe, it, expect, beforeEach } from 'vitest';
import fc from 'fast-check';
import type { CstNode, Document } from '../../core/nodes';
import { CURSOR_END, CURSOR_EXACT_START, CURSOR_START } from '../../block-component';
import { displayLength } from '../../core/lines';
import { docPathFrom } from '../../core/coordinate-spaces';
import { isBlockNode, nodeAt } from '../../tree-operations/node-primitives';
import { isCollapsedContainer } from '../../schema/reserved-chrome';
import { isStrictAncestorOf } from '../../selection/path-math';
import {
	firstCaretLeaf,
	firstLeafAtOrAfter,
	firstPath,
	lastCaretLeaf,
	lastLeafAtOrBefore,
	lastPath,
	nextCaretPath,
	previousCaretPath
} from '../../selection/path-lookup';
import { caretTargetFor } from '../../selection/caret-target';
import { wholeBlockBytes } from '../../selection/range-bytes';
import { leafAtByte } from '../../tree-operations/container-offsets';
import { wholeBlocksRemovalOf } from '../../range-edit/edit-range';
import { rangeHost } from '../../range-edit/host';
import { documentLayout } from '../../range-edit/layout';

import { blockFacts } from '../../schema/block-facts';
import { registerChromePluginsForTests } from './chrome-plugins';
import { freshOrFixedSeed } from '../invariants/arbitraries/property-seed';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { fixtureReading, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';

/** Block immediately after `path` in doc order (children before siblings), else null. */
function nextPath(doc: Document, path: number[]): number[] | null {
	const node = nodeAt(doc, path);
	if (node && 'children' in node && node.children && node.children.length > 0) {
		return [...path, 0];
	}
	let p = path.slice();
	while (p.length > 0) {
		const parentPath = p.slice(0, -1);
		const parent = nodeAt(doc, parentPath);
		if (!parent || !parent.children) return null;
		const idx = p[p.length - 1];
		if (idx + 1 < parent.children.length) {
			return [...parentPath, idx + 1];
		}
		p = parentPath;
	}
	return null;
}

/** Block immediately before `path` in doc order (deepest last descendant first), else null. */
function previousPath(doc: Document, path: number[]): number[] | null {
	if (path.length === 0) return null;
	const parentPath = path.slice(0, -1);
	const parent = nodeAt(doc, parentPath);
	if (!parent || !parent.children) return null;
	const idx = path[path.length - 1];
	if (idx > 0) {
		return lastLeafAtOrBefore(doc, [...parentPath, idx - 1]);
	}
	if (parentPath.length === 0) return null;
	return parentPath;
}

const PARAMS = { numRuns: 40, seed: freshOrFixedSeed(483001) } as const;

beforeEach(registerChromePluginsForTests);

// ── Generator ───────────────────────────────────────────────────────────────

type Block =
	| { t: 'para'; text: string }
	| { t: 'quote'; kids: Block[] }
	| { t: 'list'; items: Block[][] }
	| { t: 'table'; rows: number; cols: number; emptyCell: boolean }
	| { t: 'details/details'; open: boolean; summary: string; kids: Block[] };

const WORDS = ['alpha', 'é', '😀x', 'é', 'Ω beta', '**b**'];
const arbPara = fc
	.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 3 })
	.map((w): Block => ({ t: 'para', text: w.join(' ') }));
const arbTable = fc
	.record({
		rows: fc.integer({ min: 1, max: 3 }),
		cols: fc.integer({ min: 2, max: 4 }),
		emptyCell: fc.boolean()
	})
	.map((r): Block => ({ t: 'table', ...r }));

const { block: arbBlock } = fc.letrec<{ block: Block; kids: Block[] }>((tie) => ({
	block: fc.oneof(
		{ maxDepth: 4, depthIdentifier: 'block' },
		arbPara,
		arbTable,
		fc.oneof(tie('kids'), fc.constant<Block[]>([])).map((kids): Block => ({ t: 'quote', kids })),
		fc
			.array(
				fc.tuple(arbPara, tie('kids')).map(([p, rest]) => [p, ...rest.slice(0, 2)]),
				{ minLength: 1, maxLength: 3 }
			)
			.map((items): Block => ({ t: 'list', items })),
		fc
			.tuple(
				fc.boolean(),
				fc.constantFrom('T', ''),
				fc.oneof(tie('kids'), fc.constant<Block[]>([]))
			)
			.map(([open, summary, kids]): Block => ({ t: 'details/details', open, summary, kids }))
	),
	kids: fc.array(tie('block'), { minLength: 1, maxLength: 3 })
}));

const arbDoc = fc.record({
	blocks: fc.array(arbBlock, { minLength: 1, maxLength: 4 }),
	eol: fc.constantFrom('\n', '\r\n')
});

function linesOf(b: Block): string[] {
	switch (b.t) {
		case 'para':
			return [b.text];
		case 'quote':
			return b.kids.length > 0 ? stack(b.kids).map((l) => (l === '' ? '>' : `> ${l}`)) : ['>'];
		case 'list':
			return b.items.flatMap(([first, ...rest]) => {
				const tail = rest.length > 0 ? ['', ...stack(rest)] : [];
				return [`- ${linesOf(first)[0]}`, ...tail.map((l) => (l === '' ? '' : `  ${l}`))];
			});
		case 'table': {
			const row = (cell: (c: number) => string) =>
				'| ' + Array.from({ length: b.cols }, (_, c) => cell(c)).join(' | ') + ' |';
			const cell = (r: number, c: number) => (b.emptyCell && r + c === 0 ? '' : `c${r}${c}`);
			const body = Array.from({ length: b.rows }, (_, r) => row((c) => cell(r, c)));
			return [row((c) => `h${c}`), row(() => '-'), ...body];
		}
		case 'details/details': {
			const body = b.kids.length > 0 ? ['', ...stack(b.kids), ''] : [];
			const head = [b.open ? '<details open>' : '<details>', `<summary>${b.summary}</summary>`];
			return [...head, ...body, '</details>'];
		}
	}
}

function stack(blocks: Block[]): string[] {
	return blocks.flatMap((b, i) => (i > 0 ? ['', ...linesOf(b)] : linesOf(b)));
}

function sourceOf({ blocks, eol }: { blocks: Block[]; eol: string }): string {
	return stack(blocks).join(eol) + eol;
}

function openAll(b: Block): Block {
	if (b.t === 'details/details') return { ...b, open: true, kids: b.kids.map(openAll) };
	if (b.t === 'quote') return { ...b, kids: b.kids.map(openAll) };
	if (b.t === 'list') return { ...b, items: b.items.map((item) => item.map(openAll)) };
	return b;
}

// ── Checks ──────────────────────────────────────────────────────────────────

function isLeaf(doc: Document, path: number[]): boolean {
	const node = nodeAt(doc, path);
	return node !== null && path.length > 0 && !node.children?.length;
}

/** No ancestor of `path` is a collapsed container holding it past its title row. */
function mountedReachable(doc: Document, path: readonly number[]): boolean {
	for (let depth = 1; depth < path.length; depth++) {
		const container = nodeAt(doc, path.slice(0, depth));
		if (path[depth] >= 1 && container && isBlockNode(container)) {
			if (isCollapsedContainer(container)) return false;
		}
	}
	return true;
}

function caretLanding(doc: Document, path: number[] | null): boolean {
	return path !== null && isLeaf(doc, path) && mountedReachable(doc, path);
}

/** A table's row or cell, which nothing removes whole. */
function inGrid(doc: Document, path: number[]): boolean {
	const parent = nodeAt(doc, path.slice(0, -1));
	const lines = parent && isBlockNode(parent) ? blockFacts(parent.kind).lines : 'none';
	return lines === 'rows' || lines === 'cells';
}

function allPaths(doc: Document): number[][] {
	const out: number[][] = [];
	const visit = (children: CstNode[] | undefined, prefix: number[]) =>
		children?.forEach((child, i) => {
			out.push([...prefix, i]);
			visit(child.children, [...prefix, i]);
		});
	visit(doc.children, []);
	return out;
}

function walk(start: number[] | null, step: (p: number[]) => number[] | null): number[][] {
	const seen: number[][] = [];
	for (let p = start; p; p = step(p)) seen.push(p);
	return seen;
}

function coverageBefore(doc: Document, from: number[]): number[] | null {
	let prev = previousPath(doc, from);
	while (prev && isStrictAncestorOf(prev, from)) prev = previousPath(doc, prev);
	return prev ? lastLeafAtOrBefore(doc, prev) : null;
}

function caretWalks(doc: Document): { forward: number[][]; backward: number[][] } {
	const last = doc.children.length - 1;
	return {
		forward: walk(firstCaretLeaf(doc, [0]), (p) => nextCaretPath(doc, p)),
		backward: walk(lastCaretLeaf(doc, [last]), (p) => previousCaretPath(doc, p))
	};
}

// ── Properties ──────────────────────────────────────────────────────────────

describe('caret-reachable order', () => {
	it('draws closed details inside open ones and open ones inside closed', () => {
		const shapes = fc.sample(arbDoc, { numRuns: 300, seed: 7 }).map((d) => parse(sourceOf(d)));
		const nested = (want: boolean) =>
			shapes.some((doc) =>
				allPaths(doc).some((p) => {
					const node = nodeAt(doc, p) as CstNode;
					const parent = nodeAt(doc, p.slice(0, -1));
					return (
						node.kind === 'details/details' &&
						parent !== null &&
						isBlockNode(parent) &&
						parent.kind === 'details/details' &&
						isCollapsedContainer(node) === want &&
						isCollapsedContainer(parent) !== want
					);
				})
			);
		expect(nested(true)).toBe(true);
		expect(nested(false)).toBe(true);
	});

	it('draws summary-only details and empty leaves in a quote, a summary and a table cell', () => {
		const docs = fc.sample(arbDoc, { numRuns: 300, seed: 11 }).map((d) => parse(sourceOf(d)));
		const nodes = docs.flatMap((doc) =>
			allPaths(doc).map((p) => ({
				node: nodeAt(doc, p) as CstNode,
				parent: nodeAt(doc, p.slice(0, -1))
			}))
		);
		const emptyLeafUnder = (kind: string) =>
			nodes.some(
				({ node, parent }) =>
					!node.children?.length &&
					displayLength(node.raw) === 0 &&
					parent !== null &&
					isBlockNode(parent) &&
					parent.kind === kind
			);
		expect(
			nodes.some(({ node }) => node.kind === 'details/details' && node.children?.length === 1)
		).toBe(true);
		expect(emptyLeafUnder('details/details')).toBe(true);
		expect(emptyLeafUnder('blockquote')).toBe(true);
		expect(emptyLeafUnder('tableRow')).toBe(true);
	});

	it('walks only leaves a mounted caret can reach, the same set in both directions', () => {
		fc.assert(
			fc.property(arbDoc, (d) => {
				const doc = parse(sourceOf(d));
				const { forward, backward } = caretWalks(doc);
				for (const p of forward) expect(caretLanding(doc, p), JSON.stringify(p)).toBe(true);
				expect(backward.slice().reverse()).toEqual(forward);
			}),
			PARAMS
		);
	});

	it('resolves every node path, hidden ones included, to a reachable leaf', () => {
		fc.assert(
			fc.property(arbDoc, (d) => {
				const doc = parse(sourceOf(d));
				for (const path of allPaths(doc)) {
					for (const offset of [0, CURSOR_START, CURSOR_EXACT_START, CURSOR_END, 3]) {
						const t = caretTargetFor(doc, { path: docPathFrom(path), offset });
						expect(caretLanding(doc, t && [...t.leafPath]), `${path}@${offset}`).toBe(true);
					}
				}
			}),
			PARAMS
		);
	});

	// The neighbour is read before the removal and found by its first byte, moved by what went; a
	// removal keeping the block's line (a container's only text) keeps the caret, left to the table.
	it('takes the reachable neighbour on the side asked when the core removes a block whole', () => {
		fc.assert(
			fc.property(arbDoc, (d) => {
				const source = sourceOf(d);
				const doc = parse(source);
				const laid = measured(doc);
				const layout = documentLayout(laid);
				const host = rangeHost(fixtureReading(), { source, measured: laid, layout });
				const leaves = caretWalks(doc).forward;
				for (const path of allPaths(doc).filter(
					(p) => !inGrid(doc, p) && mountedReachable(doc, p)
				)) {
					const range = wholeBlockBytes(doc, layout, path);
					const last = lastCaretLeaf(doc, path);
					if (!range || !last) continue;
					const taken = leaves.filter(
						(p) => !isStrictAncestorOf(path, p) && p.join() !== path.join()
					);
					const sides = {
						backspace: previousCaretPath(doc, path) ?? nextCaretPath(doc, last),
						delete: nextCaretPath(doc, last) ?? previousCaretPath(doc, path)
					};
					for (const gesture of ['backspace', 'delete'] as const) {
						const neighbour = sides[gesture];
						const removed = wholeBlocksRemovalOf(source, range, gesture, 'source', host);
						const result = parse(removed.source);
						if (caretWalks(result).forward.length !== taken.length) continue;
						const shift = source.length - removed.source.length;
						const at = (byte: number) => {
							const leaf = leafAtByte(measured(result), byte);
							const t = leaf && caretTargetFor(result, { path: docPathFrom(leaf.path), offset: 0 });
							return t && [...t.leafPath];
						};
						const start = neighbour && layout.byteOf(neighbour, 0);
						const got = at(removed.caret.at);
						const where = `${JSON.stringify(source)} ${path} ${gesture}`;
						if (typeof start === 'number')
							expect(got, where).toEqual(at(start < range.from ? start : start - shift));
						expect(caretLanding(result, got), where).toBe(true);
					}
				}
			}),
			PARAMS
		);
	});

	it('equals the coverage order when nothing is collapsed', () => {
		fc.assert(
			fc.property(arbDoc, (d) => {
				const doc = parse(sourceOf({ ...d, blocks: d.blocks.map(openAll) }));
				const { forward, backward } = caretWalks(doc);
				const coverage = walk(firstPath(doc), (p) => {
					const next = nextPath(doc, p);
					return next ? firstLeafAtOrAfter(doc, next) : null;
				});
				expect(forward).toEqual(coverage);
				expect(backward).toEqual(walk(lastPath(doc), (p) => coverageBefore(doc, p)));
			}),
			PARAMS
		);
	});
});
