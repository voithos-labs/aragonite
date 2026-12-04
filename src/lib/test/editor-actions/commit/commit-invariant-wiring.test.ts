// The commit must run the invariant predicates over the nodes it touched. Each commit family
// wires them separately, so each gets its own case.
// Miss-analysis: the predicates were tested only as pure functions, never through a commit.

import { describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { asDocPath } from '#lib/core/coordinate-spaces.js';
import { createBlockEditActions } from '#lib/editor-actions/block-edit.js';
import type { MultiScopeTarget } from '#lib/action-contracts.js';
import type { CstNode } from '#lib/core/nodes.js';
import type { SharingState } from '#lib/tree-operations/sharing.js';
import { ensureUnsharedChild } from '#lib/tree-operations/unshare.js';
import { makeBlockListState, makeEditorActionsDeps } from '#lib/test/harness/editor-actions.js';
import { drainDevWarns, takeDevWarnsOf } from '#lib/test/support/warn-gate.js';

function firesStaleRaw(): boolean {
	return takeDevWarnsOf('invariant:stale-raw').length > 0;
}

// The commit rebuilds the outer ancestors but never the nested child, so a stale raw
// planted there survives to assertCommittedNodes, where checkStaleRaw recurses.
const NESTED_BQ = '> outer\n>\n> > nested one\n> > nested two\n';

// Copied before the write, as a commit's own writes are, so the planted bytes reach no undo entry.
function corruptNestedBlockquote(outer: CstNode, sharing: SharingState): void {
	const at = outer.children?.findIndex((c) => c.kind === 'blockquote') ?? -1;
	if (at < 0) throw new Error('fixture has no nested blockquote to corrupt');
	ensureUnsharedChild(outer, at, sharing).raw = '> DESYNCED\n';
}

describe('commit sequence fires the node invariants over its touched nodes', () => {
	// ── Family 1: multi-scope container branch (the `touchedNodes` thunk) ────────
	it('a container-branch commit that leaves a nested raw stale fires stale-raw', async () => {
		const { deps } = makeEditorActionsDeps(parse(NESTED_BQ).children);
		const controller = createUndoController(deps);
		const outer = () => deps.doc.children[0];
		const scopes: MultiScopeTarget[] = [
			{ node: outer(), state: makeBlockListState(outer), path: [0] }
		];

		drainDevWarns();
		await controller.commitMultiScope({
			scopes,
			snapshot: { path: asDocPath([0]), offset: 0 },
			mutate: (views) => {
				corruptNestedBlockquote(views[0].node as CstNode, deps.sharing);
				return [{ op: 'noop' }];
			},
			op: { kind: 'metadataUpdate', eventPath: asDocPath([0]), detail: { fields: ['ordered'] } }
		});

		expect(firesStaleRaw(), 'expected an invariant:stale-raw fire').toBe(true);
	});

	// ── Family 2: top-level metadata-noop document branch (explicit touchedNodes) ─
	// `op: 'noop'` names no changed node, so this branch must name it or the node goes unchecked.
	it('a top-level updateBlockMetadata over a stale nested raw fires stale-raw', async () => {
		// A list, since a quote carries no metadata to write.
		const listed = '- outer\n\n' + NESTED_BQ.replace(/^/gm, '  ');
		const { deps } = makeEditorActionsDeps(parse(listed).children);
		const controller = createUndoController(deps);
		const blockEdit = createBlockEditActions(deps, controller);
		const item = ensureUnsharedChild(deps.doc.children[0], 0, deps.sharing);
		corruptNestedBlockquote(item, deps.sharing);

		drainDevWarns();
		await blockEdit.updateBlockMetadata(0, { ordered: false });

		expect(firesStaleRaw(), 'expected an invariant:stale-raw fire').toBe(true);
	});

	// ── The keyed-container ids at every depth below a touched node ──────────────
	it('a commit that leaves a nested container’s ids out of step fires child-id-parity', async () => {
		const { deps } = makeEditorActionsDeps(parse(NESTED_BQ).children);
		const controller = createUndoController(deps);
		const outer = () => deps.doc.children[0];
		const scopes: MultiScopeTarget[] = [
			{ node: outer(), state: makeBlockListState(outer), path: [0] }
		];

		drainDevWarns();
		await controller.commitMultiScope({
			scopes,
			snapshot: { path: asDocPath([0]), offset: 0 },
			mutate: (views) => {
				const nested = (views[0].node as CstNode).children?.find((c) => c.kind === 'blockquote');
				if (!nested) throw new Error('fixture has no nested blockquote');
				nested.childIds = [];
				return [{ op: 'noop' }];
			},
			op: { kind: 'metadataUpdate', eventPath: asDocPath([0]), detail: { fields: ['ordered'] } }
		});

		const fired = takeDevWarnsOf('invariant:child-id-parity').length > 0;
		expect(fired, 'expected an invariant:child-id-parity fire').toBe(true);
	});
});
