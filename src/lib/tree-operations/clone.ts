import type { CstNode } from '../core/nodes';
import type { NodeView } from '../core/node-views';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { checkCloneSafeMetadata } from '../invariants/node-shape';

export function cloneNode(node: NodeView): CstNode {
	// `kind` is a runtime value spanning every union member, so no literal member matches; the
	// cast is the generic clone, mirroring `copyNode`'s spread (`unshare.ts`).
	const cloned = {
		kind: node.kind,
		leadingTrivia: node.leadingTrivia,
		raw: node.raw
	} as CstNode;

	if (node.metadata) {
		assertInvariant('clone-safe-metadata', () => checkCloneSafeMetadata(node));
		cloned.metadata = cloneMetadata(node.metadata);
	}

	if (node.children) {
		cloned.innerPrefix = node.innerPrefix;
		cloned.children = node.children.map(cloneNode);
		cloned.innerSuffix = node.innerSuffix;
		if (node.childIds) cloned.childIds = [...node.childIds];
		if (node.markerWidths) cloned.markerWidths = node.markerWidths.slice();
	}

	return cloned;
}

// Snapshots must share no mutable reference with the live tree, or an in-place splice on
// live metadata reaches the snapshot. One level deep suffices; metadata nests no deeper (G1.6).
export function cloneMetadata(
	meta: NonNullable<NodeView['metadata']>
): NonNullable<CstNode['metadata']> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(meta)) {
		out[k] = Array.isArray(v) ? [...v] : v;
	}
	return out as unknown as NonNullable<CstNode['metadata']>;
}
