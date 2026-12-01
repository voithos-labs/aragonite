/** The in-repo sweeps' runner over the kind kit: every headless cell for one kind, thrown or reported. */

import type { AnyBlockKind } from '#lib/core/nodes.js';
import { KIND_CELL_CONTRACTS } from '#lib/testing/cell-contracts.js';
import type { CheckContext } from '#lib/testing/check-context.js';
import { runCells } from '#lib/testing/conformance-core.js';
import {
	kindKit,
	type KindCellReport,
	type KindConformanceProfile
} from '#lib/testing/kind-conformance.js';

export interface KindConformanceReport {
	kind: AnyBlockKind;
	cells: KindCellReport[];
}

/** Runs every headless cell for `kind` over `sample` (its first unless told), or throws naming each
 *  failed cell; a sample that parses to no node of the kind fails the run outright. */
export async function runKindCells(
	context: CheckContext,
	kind: AnyBlockKind,
	profile: KindConformanceProfile = {},
	sample?: string
): Promise<KindConformanceReport> {
	const { cells, run } = kindKit(context, kind, profile, sample);
	const cellReports = await runCells(cells, run, {
		subject: kind,
		heading: `kind conformance failed for "${kind}"`,
		contracts: KIND_CELL_CONTRACTS
	});
	return { kind, cells: cellReports };
}
