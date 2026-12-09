/** The built-in container sweep's check that a profile asserts at least one cell it declares. */

import type { AnyBlockKind } from '#lib/core/nodes.js';
import { assert, assertReasonDocumented } from '#lib/testing/conformance-core.js';
import { BUILTIN_CONTAINER_CELLS, type BuiltinContainerProfile } from './builtin-container-cells';

/** `declarations` doesn't count: it asserts for every kind, so counting it would let a profile that
 *  excuses everything pass. */
export function assertProfileCoverageFloor(
	kind: AnyBlockKind,
	profile: BuiltinContainerProfile
): void {
	const asserts = BUILTIN_CONTAINER_CELLS.filter(
		(c) => c.coverage?.({ kind, profile }).mode === 'assert'
	);
	if (asserts.length > 0) {
		assert(
			profile.wholeProfileExemption === undefined,
			`${kind} declares a wholeProfileExemption while ${asserts.length} behavioral cell(s) assert`
		);
		return;
	}
	assert(
		profile.wholeProfileExemption !== undefined,
		`${kind} excuses every behavioral cell, so the kit asserts nothing about it — declare ` +
			`wholeProfileExemption with the reason the kind is covered elsewhere, or assert a cell`
	);
	assertReasonDocumented(profile.wholeProfileExemption, `${kind} wholeProfileExemption`);
}
