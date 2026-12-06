import { defaultCheckContext } from '#lib/testing/check-context.js';
import { describe, it, expect } from 'vitest';
import { isBuiltinBlockKind } from '#lib/core/nodes.js';
import {
	getAllRegisteredKinds,
	getBlockKindDescriptor
} from '#lib/schema/block-kind-descriptor.js';
import { assertReasonDocumented, runCell } from '#lib/testing/conformance-core.js';
import { reversedAncestryLeavesRootStale } from '#lib/testing/container-conformance.js';
import { BUILTIN_CONTAINER_CELLS } from './builtin-container-cells';
import { assertProfileCoverageFloor } from './assert-profile-coverage-floor';
import { CONTAINER_PROFILES } from './builtin-container-profiles';
import {
	checkListIndentOneUndo,
	checkTableColumnOneUndo,
	checkTableLocalIndexAddressing
} from './builtin-container-drivers';

// Built-ins only: a plugin container is absent from this process's registry unless its own
// suite installed it; `check()` derives a plugin container's rows from its sample.
const registeredContainerKinds = getAllRegisteredKinds()
	.filter(isBuiltinBlockKind)
	.filter((k) => getBlockKindDescriptor(k).isContainer);

// ── Completeness: the auto-coverage mechanism ───────────────────────────────────
// Both directions fail: an unprofiled container kind slips through untested, and a stale
// profile means the map drifted from the registry.

describe('G4.3 container conformance: registry coverage', () => {
	it('every registered container kind has a conformance profile', () => {
		const missing = registeredContainerKinds.filter((k) => !CONTAINER_PROFILES[k]);
		expect(missing, 'unprofiled registered container kinds').toEqual([]);
	});

	it('every conformance profile maps to a registered container kind', () => {
		const stale = Object.keys(CONTAINER_PROFILES).filter(
			(k) => !registeredContainerKinds.includes(k as (typeof registeredContainerKinds)[number])
		);
		expect(stale, 'profiles with no matching registered container').toEqual([]);
	});

	it('derives a non-empty container set from the registry', () => {
		expect(registeredContainerKinds.length).toBeGreaterThan(0);
	});

	// The kit reaches these ops only through the drivers, so an excuse here would drop their only
	// coverage without a red.
	it('the table and list assert their driven cells through their drivers', () => {
		expect(CONTAINER_PROFILES.table).toMatchObject({
			localIndex: { mode: 'assert' },
			multiScope: { mode: 'assert' },
			drivers: {
				gridLocalIndex: checkTableLocalIndexAddressing,
				multiScope: checkTableColumnOneUndo
			}
		});
		expect(CONTAINER_PROFILES.list).toMatchObject({
			multiScope: { mode: 'assert' },
			drivers: { multiScope: checkListIndentOneUndo }
		});
	});

	// The floor under the matrix: five excused cells is five reviewed reasons and zero coverage.
	it.each(registeredContainerKinds)('%s asserts at least one behavioral cell', (kind) => {
		assertProfileCoverageFloor(kind, CONTAINER_PROFILES[kind]!);
	});
});

// ── Parametrized per-kind kit ───────────────────────────────────────────────────
// Cells come from the kit's own manifest, so a cell added there runs over every built-in the day
// it lands, and one case per cell keeps a failure naming the invariant that broke.

describe.each(registeredContainerKinds)('G4.3 conformance kit — %s', (kind) => {
	const profile = CONTAINER_PROFILES[kind]!;

	// An excused cell runs nothing, so it is listed as skipped with its reason; one with a falsifier
	// still runs it.
	const excuses: [string, string][] = [];
	for (const cell of BUILTIN_CONTAINER_CELLS) {
		const coverage = cell.coverage?.({ kind, profile }) ?? { mode: 'assert' as const };
		if (coverage.mode !== 'assert') excuses.push([cell.cell, coverage.reason]);
		if (coverage.mode !== 'assert' && !cell.falsify) {
			it.skip(`${cell.cell}: ${coverage.reason}`);
		} else {
			it(cell.cell, async () => {
				await runCell(cell, { context: defaultCheckContext, kind, profile }, kind);
			});
		}
	}

	it.runIf(excuses.length > 0)('every excused cell says why', () => {
		for (const [cell, reason] of excuses) assertReasonDocumented(reason, `${kind} ${cell}`);
	});

	// Non-vacuous ancestry: a reversed (outer-first) rebuild must leave the root stale.
	it.runIf(profile.ancestry.mode === 'assert')('ancestry check is non-vacuous', () => {
		expect(
			reversedAncestryLeavesRootStale(defaultCheckContext, profile),
			`reversed rebuild leaves "${kind}" root stale`
		).toBe(true);
	});
});
