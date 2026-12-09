import type { DocumentView, NodeView } from '../core/node-views';
import { getBlockKindDescriptor, type BlockKindDescriptor } from '../schema/block-kind-descriptor';
import type { CompiledMatcher } from './matcher';

/** `start`/`end` are raw offsets into the matched block's own raw; public API, so they
 *  stay `number`, and the DOM entry points brand them. */
export interface Match {
	path: number[];
	start: number;
	end: number;
	groups?: string[];
}

// A childless opaque container has no leaves to carry its text, so its own raw matches like
// a leaf. Strip/grid containers stay walk-only even when empty: their raw is marker syntax.
const scansOwnRaw = (node: NodeView, desc: BlockKindDescriptor): boolean =>
	desc.containerContract === 'opaque' && (node.children?.length ?? 0) === 0;

/** One searchable leaf: the text a scan reads and the path its matches carry. */
export interface ScanTarget {
	path: number[];
	raw: string;
}

/** The searchable leaves of `node`, at `path`, in document order. */
export function leavesOf(node: NodeView, path: number[], out: ScanTarget[] = []): ScanTarget[] {
	const desc = getBlockKindDescriptor(node.kind);
	if (desc.isContainer && !scansOwnRaw(node, desc)) {
		// A container's raw repeats its children's text; only leaves carry it.
		(node.children ?? []).forEach((child, i) => leavesOf(child, [...path, i], out));
	} else if (desc.editable) {
		out.push({ path, raw: node.raw });
	}
	return out;
}

export function scanDocument(doc: DocumentView, matcher: CompiledMatcher): Match[] {
	const out: Match[] = [];
	doc.children.forEach((node, i) => {
		for (const { path, raw } of leavesOf(node, [i])) {
			for (const r of matcher.findAll(raw))
				out.push({ path, start: r.start, end: r.end, groups: r.groups });
		}
	});
	return out;
}
