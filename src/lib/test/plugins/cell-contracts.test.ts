import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { anchorsOf } from '../../../../scripts/docs/check-codebase-map.mjs';
import { CONTRACT_ANCHOR } from '#lib/testing/cell-contracts.js';

// A failing cell's message sends its author to a section of the published testing guide, so a
// renamed heading there would strand every failure that points at it.
const TESTING_GUIDE = 'docs/guide/plugin-testing.md';

describe('every conformance failure names a section the testing guide holds', () => {
	it('the anchor the failures cite is a heading in the guide', () => {
		expect(anchorsOf(readFileSync(TESTING_GUIDE, 'utf8'))).toContain(CONTRACT_ANCHOR);
	});
});
