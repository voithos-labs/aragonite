/** The in-repo sweeps' runner over the kind kit: every headless cell for one kind, thrown or reported. */

import type { AnyBlockKind } from '#lib/core/nodes.js';
import { CONTRACT_ANCHOR, KIND_CELL_CONTRACTS } from '#lib/testing/cell-contracts.js';
import type { CheckContext } from '#lib/testing/check-context.js';
import { settleCells } from '#lib/testing/conformance-core.js';
import {
	kindKit,
	type KindCellReport,
	type KindConformanceProfile
} from '#lib/testing/kind-conformance.js';

export interface KindConformanceReport {
	kind: AnyBlockKind;
	cells: KindCellReport[];
}

/** Runs every headless cell for `kind` over `sample` (its first unless told), or throws one error
 *  naming each failed cell and the contract it breaks. */
export async function runKindCells(
	context: CheckContext,
	kind: AnyBlockKind,
	profile: KindConformanceProfile = {},
	sample?: string
): Promise<KindConformanceReport> {
	const { cells, run } = kindKit(context, kind, profile, sample);
	const settled = await settleCells(cells, run, kind);
	const failures = settled.flatMap((s) =>
		s.status === 'failed'
			? [
					`${s.cell}: ${s.detail}\n    breaks: ${KIND_CELL_CONTRACTS[s.cell]} ` +
						`(plugin-testing.md#${CONTRACT_ANCHOR})`
				]
			: []
	);
	if (failures.length > 0) {
		const message = `kind conformance failed for "${kind}":\n  - ${failures.join('\n  - ')}`;
		throw Object.assign(new Error(message), { cells: settled });
	}
	return { kind, cells: settled as KindCellReport[] };
}
