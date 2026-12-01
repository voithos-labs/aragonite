/**
 * The cell runner, assertion helpers and tree traversals the block and container cells share. A
 * failure is a plain thrown `Error`, so using one never forces a suite to load a test runner.
 */

import type { AnyBlockKind, CstNode, Document } from '../core/nodes';
import { ancestorsOf, walkBlocks } from '../core/paths';
import { blockNodeAt } from '../tree-operations/node-primitives';
import { showValue as show } from '../core/metadata-parity';
import { cellFailure, type CellContract } from './cell-contracts';
import type { CheckContext } from './check-context';
import type { SelectionPoint } from '../selection/primitives';
import { createSelectionState } from '../selection/selection-state.svelte';
import { rangeClipboard } from '../selection/range-clipboard';
import { documentBytes } from '../selection/range-bytes';
import { measured } from '../tree-operations/top-level-starts';
import { serialize } from '../core/serializer';
import { coverRange, rangeCoverage } from '../selection/range-coverage';
import { writeContainerRaw } from '../schema/container-writer';

export { show };

// ── Coverage vocabulary ──────────────────────────────────────────────────────

/**
 * How a cell is covered: `assert` runs the real check, `exempt` means the invariant has nothing
 * to test here, `boundary` means it needs something headless code cannot reach. Both of the
 * non-asserting modes carry a real reason, so nothing is ever skipped silently.
 */
export type ConformanceCoverage =
	{ mode: 'assert' } | { mode: 'exempt'; reason: string } | { mode: 'boundary'; reason: string };

// ── Cell runner ──────────────────────────────────────────────────────────────

export type CellStatus = 'asserted' | 'exempt' | 'boundary';

export interface CellReport<Cell extends string = string> {
	cell: Cell;
	status: CellStatus;
	/** Why a cell was excused, or which mechanism an asserted cell drove. */
	detail?: string;
}

/** What a check returns: nothing or a detail line when it ran, or an explicit status when it
 *  could not do its work, which is never reported `asserted`. */
export type CellOutcome = void | string | { status: CellStatus; detail: string };

export interface KitCell<Cell extends string, Ctx> {
	cell: Cell;
	/** The profile's declaration for the cell; a cell without one always runs. */
	coverage?: (declared: Omit<Ctx, 'context'>) => ConformanceCoverage;
	run: (ctx: Ctx) => CellOutcome | Promise<CellOutcome>;
	/** Throws when the declared excuse can be disproved. */
	falsify?: (ctx: Ctx) => void;
}

/** Runs one cell, or throws its failure; `subject` names the kind or handler in messages. */
export async function runCell<Cell extends string, Ctx>(
	kitCell: KitCell<Cell, Ctx>,
	ctx: Ctx,
	subject: string
): Promise<CellReport<Cell>> {
	const { cell } = kitCell;
	const coverage = kitCell.coverage?.(ctx) ?? { mode: 'assert' };
	if (coverage.mode !== 'assert') {
		assertExemptionDocumented(coverage, `${subject} ${cell}`);
		kitCell.falsify?.(ctx);
		return { cell, status: coverage.mode, detail: coverage.reason };
	}
	const outcome = await kitCell.run(ctx);
	if (outcome === undefined) return { cell, status: 'asserted' };
	if (typeof outcome === 'string') return { cell, status: 'asserted', detail: outcome };
	if (outcome.status !== 'asserted') {
		assertReasonDocumented(outcome.detail, `${subject} ${cell} ${outcome.status} reason`);
	}
	return { cell, ...outcome };
}

/** A cell as a run left it: its report, or what it threw. */
export type SettledCell<Cell extends string = string> =
	CellReport<Cell> | { cell: Cell; status: 'failed'; detail: string };

/** Runs every cell, keeping each failure as a settled cell instead of throwing it. */
export async function settleCells<Cell extends string, Ctx>(
	cells: readonly KitCell<Cell, Ctx>[],
	ctx: Ctx,
	subject: string
): Promise<SettledCell<Cell>[]> {
	const settled: SettledCell<Cell>[] = [];
	for (const kitCell of cells) {
		try {
			settled.push(await runCell(kitCell, ctx, subject));
		} catch (error) {
			settled.push({ cell: kitCell.cell, status: 'failed', detail: (error as Error).message });
		}
	}
	return settled;
}

/** Runs every cell; throws one `Error` under `heading` naming each failure and its contract,
 *  `earlier` ones (already in `cellFailure` form) first, and carrying the settled `cells`. */
export async function runCells<Cell extends string, Ctx>(
	cells: readonly KitCell<Cell, Ctx>[],
	ctx: Ctx,
	names: { subject: string; heading: string; contracts: Record<Cell, CellContract> },
	earlier: readonly string[] = []
): Promise<CellReport<Cell>[]> {
	const settled = await settleCells(cells, ctx, names.subject);
	const failures = [
		...earlier,
		...settled.flatMap((s) =>
			s.status === 'failed' ? [cellFailure(s.cell, s.detail, names.contracts[s.cell])] : []
		)
	];
	if (failures.length > 0) {
		const message = `${names.heading}:\n  - ${failures.join('\n  - ')}`;
		throw Object.assign(new Error(message), { cells: settled });
	}
	return settled as CellReport<Cell>[];
}

// ── Assertion kit ────────────────────────────────────────────────────────────

export function fail(message: string): never {
	throw new Error(message);
}

export function assert(condition: unknown, message: string): asserts condition {
	if (!condition) fail(message);
}

export function assertIs(actual: unknown, expected: unknown, message: string): void {
	if (!Object.is(actual, expected)) {
		fail(`${message} — expected ${show(expected)}, got ${show(actual)}`);
	}
}

export function assertIndices(
	actual: readonly number[],
	expected: readonly number[],
	message: string
): void {
	if (actual.length !== expected.length || actual.some((v, i) => v !== expected[i])) {
		fail(`${message} — expected [${expected}], got [${actual}]`);
	}
}

/** A documented reason says something, never a bare token: a skip has to be visible. */
export function assertReasonDocumented(reason: string, label: string): void {
	assert(reason.length > 20, `${label} is documented`);
}

/** An exempt or boundary cell carries a real reason, so the skip stays visible. */
function assertExemptionDocumented(cell: ConformanceCoverage, label: string): void {
	if (cell.mode === 'assert') {
		fail(`assertExemptionDocumented called on an 'assert' cell: ${label}`);
	}
	assertReasonDocumented(cell.reason, `${label} ${cell.mode} reason`);
}

/** A rebuild of a freshly parsed node keeps the parsed bytes. Writes `node.raw` in place: pass a
 *  fresh parse, never a node a cell shares. */
export function assertRebuildKeepsParsedBytes(
	context: CheckContext,
	node: CstNode,
	label: string
): void {
	const before = node.raw;
	try {
		writeContainerRaw(node, context.grammar);
	} catch (error) {
		fail(`${label}'s writer throws over a parsed fixture: ${(error as Error).message}`);
	}
	assertIs(node.raw, before, `${label}'s writer keeps the bytes it was parsed from`);
}

// ── Cell subjects ────────────────────────────────────────────────────────────

/** Where a cell's node sits: a document-rooted path, or the first node of the kind in pre-order. */
export type SubjectAt = readonly number[] | 'first';

/** The path to the node a cell checks, failing unless a node of `kind` sits there, so no cell
 *  reports `asserted` over another kind; `label` names the fixture in the failure. */
export function subjectPath(
	doc: Document,
	kind: AnyBlockKind,
	at: SubjectAt,
	label: string
): number[] {
	const path = at === 'first' ? findFirstPathOfKind(doc, kind) : [...at];
	if (!path) fail(`${label} parses to no "${kind}" node`);
	const found = blockNodeAt(doc, path)?.kind;
	if (found !== kind) {
		const held = found === undefined ? 'no node' : `a "${found}"`;
		fail(`${label} holds ${held} at [${path}], not the "${kind}" under test`);
	}
	return path;
}

export function subjectNode(
	doc: Document,
	kind: AnyBlockKind,
	at: SubjectAt,
	label: string
): CstNode {
	return nodeAtPath(doc, subjectPath(doc, kind, at, label));
}

// ── Tree walks ───────────────────────────────────────────────────────────────

export function firstChildOfKind(
	context: CheckContext,
	source: string,
	kind: AnyBlockKind
): CstNode {
	const node = subjectNode(context.parse(source), kind, [0], 'the sample');
	assert(node.children, 'sample container has children');
	return node;
}

export function nodeAtPath(doc: Document, path: number[]): CstNode {
	const node = blockNodeAt(doc, path);
	assert(node, 'path resolves to a block node');
	return node;
}

/** First node of `kind` in a pre-order traversal (the kind may be nested below the root). */
export function findFirstOfKind(root: Document | CstNode, kind: AnyBlockKind): CstNode | null {
	let found: CstNode | null = null;
	walkBlocks(root, (node) => {
		if (node.kind !== kind) return;
		found = node;
		return 'stop';
	});
	return found;
}

/** Path from `root` to the first node of `kind` in a pre-order traversal, or null. */
function findFirstPathOfKind(root: Document | CstNode, kind: AnyBlockKind): number[] | null {
	let found: number[] | null = null;
	walkBlocks(root, (node, path) => {
		if (node.kind !== kind) return;
		found = path;
		return 'stop';
	});
	return found;
}

export function pathPassesThroughKind(
	doc: Document,
	leafPath: number[],
	kind: AnyBlockKind
): boolean {
	return ancestorsOf(doc, leafPath).some((node) => node.kind === kind);
}

/** Copies through the production selection code, so a kind whose endpoints `SelectionState`
 *  normalizes is copied the way the editor copies it. */
export function copyThroughFunnel(
	context: CheckContext,
	doc: Document,
	anchor: SelectionPoint,
	focus: SelectionPoint
): string {
	const selection = createSelectionState({ getDoc: () => doc });
	selection.enterCrossBlock(anchor, focus);
	const { start, end } = selection;
	if (!start || !end) fail('the selection funnel refused the cross-block endpoint pair');
	const laid = measured(doc);
	const bytes = documentBytes({
		version: () => 0,
		doc: () => doc,
		source: () => serialize(doc),
		measured: () => laid,
		// A document measured for this one read keeps nothing a write could leave wrong.
		vouch: () => true
	});
	const coverage = rangeCoverage(doc, coverRange(doc, start, end));
	return rangeClipboard(bytes, coverage, context.reading())?.text ?? '';
}
