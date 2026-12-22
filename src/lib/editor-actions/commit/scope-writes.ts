/**
 * The writes a commit scope hands its mutation below its own list: copying a path, writing a leaf
 * and splicing a list there. The commit fixes up every list a mutation owned and rebuilds its path
 * once it returns, so a mutation never copies, fixes up or rebuilds a deep path itself.
 */

import type { CstNode, Document } from '../../core/nodes';
import type { LineEnding } from '../../core/lines';
import type { GrammarView } from '../../schema/block-openers';
import type { ContainerScope } from '../../action-contracts';
import { bodyUnder, type BodyParent } from '../../tree-operations/node-primitives';
import { assignIds } from '../../block-id';
import type { SharingState } from '../../tree-operations/sharing';
import { ensureUnsharedPath } from '../../tree-operations/unshare';
import { fixUpEdit, spliceFixedUp } from '../../tree-operations/fix-up/apply';
import { updateNodeContent } from '../../tree-operations/content-write';
import {
	applyStructuralChangeToIdsRefs,
	changeBetweenIds,
	recordChildIdsChange
} from '../../tree-operations/structural-change';
import {
	rebuildUnsharedChain,
	sharedChainLevels,
	type ContainerReclassification
} from '../../tree-operations/chain-rebuild';
import { attachedChainPrefix } from '../../tree-operations/node-primitives';

export interface ScopeWriter extends Pick<ContainerScope, 'own' | 'writeLeaf' | 'splice'> {
	/** The scope's list, which every path below it starts from. */
	readonly body: BodyParent;
	/** The paths the mutation owned below the scope and their nodes, outermost first. */
	readonly owned: readonly OwnedPath[];
	/** The lists a leaf write ran its fix-up in, by their children arrays. */
	readonly settledLists: ReadonlySet<readonly CstNode[]>;
	/** Runs the commit's fix-up over `node`'s list when the mutation owned and changed it; once. */
	fixUpOwned(node: CstNode): void;
}

export interface OwnedPath {
	path: readonly number[];
	chain: CstNode[];
}

/** The writes below `root`, the scope's own node or the document's working body. */
export function createScopeWriter(
	root: CstNode | (Document & BodyParent),
	sharing: SharingState,
	grammar: GrammarView,
	lineEnding: LineEnding
): ScopeWriter {
	const children = root.children!;
	const body: BodyParent = 'owner' in root ? root : { children, owner: root, lineEnding };
	const owned: OwnedPath[] = [];
	const settledLists = new Set<readonly CstNode[]>();
	// Each owned list as it stood before the mutation wrote it, which its fix-up reads the edit off.
	const asOwned = new Map<CstNode, { children: CstNode[]; ids: string[] }>();

	const below = (rel: readonly number[]): CstNode[] => {
		const chain = ensureUnsharedPath({ children }, [...rel], sharing);
		// A short chain stops above a node an undo entry may still share, so nothing is written there.
		if (chain.length !== rel.length) {
			throw new Error(`commit scope: no node at [${rel.join(',')}]`);
		}
		return chain;
	};

	return {
		body,
		owned,
		settledLists,
		own(rel) {
			const chain = below(rel);
			if (chain.length > 0) owned.push({ path: [...rel], chain });
			const node = chain.at(-1);
			if (node?.children && !asOwned.has(node)) {
				node.childIds ??= assignIds(node.children);
				asOwned.set(node, { children: [...node.children], ids: [...node.childIds] });
			}
			return chain;
		},
		writeLeaf(rel, write) {
			// The leaf's own bytes are the write's; the containers above it are the commit's.
			const chain = below(rel);
			const holder = chain.length > 1 ? chain[chain.length - 2] : null;
			if (holder) owned.push({ path: rel.slice(0, -1), chain: chain.slice(0, -1) });
			const list = holder ? { children: holder.children!, owner: holder, lineEnding } : body;
			settledLists.add(list.children);
			const settled = updateNodeContent(list, rel[rel.length - 1], write, grammar, sharing);
			recordChildIdsChange(holder ?? root, settled.change);
			return settled;
		},
		splice(rel, at, count, add) {
			const chain = below(rel);
			const parent = chain.length > 0 ? chain[chain.length - 1] : root;
			spliceFixedUp(parent, at, count, add, grammar, sharing, lineEnding);
		},
		fixUpOwned(node) {
			const was = asOwned.get(node);
			if (!was) return;
			asOwned.delete(node);
			let change = changeBetweenIds(was.ids, node.childIds ?? []);
			if (change.op === 'noop') return;
			if (change.op === 'replace' && Object.keys(change.idMap ?? {}).length === 0) {
				// Several moves took blocks out and put others in, none of them in another's place, where
				// it would take that block's blank line.
				was.children.splice(change.at, change.count);
				was.ids.splice(change.at, change.count);
				change = { op: 'insert', at: change.at, count: change.newCount };
			}
			const edit = { change, before: was.children };
			const settled = fixUpEdit(bodyUnder(node, lineEnding), edit, grammar, sharing).change;
			if (settled === change) return;
			applyStructuralChangeToIdsRefs(settled, was.ids, new Array(was.ids.length));
			node.childIds = was.ids;
		}
	};
}

/**
 * Fixes up every list the writers owned and rebuilds its path, deepest scope first and each once,
 * before a scope's own list is fixed up, since a fix-up reads the bytes of the containers it holds.
 */
export function rebuildOwnedChains(
	writers: readonly ScopeWriter[],
	sharing: SharingState,
	grammar: GrammarView
): ContainerReclassification[] {
	const chains = writers.flatMap((writer) =>
		standingChains(writer, sharing)
			.map((chain) => ({ writer, chain }))
			.sort((a, b) => b.chain.length - a.chain.length)
	);
	const levels = sharedChainLevels(chains.map((o) => o.chain));
	return chains.flatMap(({ writer, chain }, i) => {
		// Everything below the chain's last node is rebuilt by now, and the node itself is not.
		if (chain.length > 0) writer.fixUpOwned(chain[chain.length - 1]);
		return rebuildUnsharedChain(writer.body, chain, sharing, null, grammar, undefined, levels[i]);
	});
}

/** The chain down to each node the writer owned, as the tree now stands: a move can write a list and
 *  then carry it along in an item, so one its own chain lost is looked for below what it owned. */
function standingChains(writer: ScopeWriter, sharing: SharingState): CstNode[][] {
	const chains = writer.owned.map(({ chain }) => attachedChainPrefix(writer.body, chain));
	const standing = new Set(chains.flat());
	// An emptied container left the tree for good, so only one that still holds blocks was carried.
	const carried = new Set(
		writer.owned.flatMap(({ chain }) => chain.filter((n) => !standing.has(n) && n.children?.length))
	);
	if (carried.size === 0) return chains;
	const look = (node: CstNode, above: CstNode[]): void => {
		// Whatever holds a carried node was written to take it, so nothing shared does.
		if (!node.children || sharing.isShared(node)) return;
		const chain = [...above, node];
		if (carried.has(node)) chains.push(chain);
		for (const child of node.children) look(child, chain);
	};
	for (const top of new Set(chains.flatMap((chain) => chain.slice(0, 1)))) look(top, []);
	return chains;
}
