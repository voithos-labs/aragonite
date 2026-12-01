// Miss-analysis: each file reset the plugin platform in hooks of its own, so a file without one
// leaked its registrations into its next test, and no test pinned the setup file doing it for all.

import { beforeAll, describe, it, expect } from 'vitest';
import {
	isBlockKindRegistered,
	tryGetBlockKindDescriptor
} from '#lib/schema/block-kind-descriptor.js';
import { testLeaf } from '#lib/test/harness/test-kinds.js';

const LOADED_KIND = 'reset-probe-loaded';
const BEFORE_ALL_KIND = 'reset-probe-before-all';
const TEST_KIND = 'reset-probe-test';

const isRegistered = isBlockKindRegistered;

testLeaf(LOADED_KIND);

describe('the unit setup resets the plugin platform before every test', () => {
	beforeAll(() => {
		testLeaf(BEFORE_ALL_KIND);
	});

	it('drops what the file registered as it loaded and in beforeAll', () => {
		expect(isRegistered(LOADED_KIND)).toBe(false);
		expect(isRegistered(BEFORE_ALL_KIND)).toBe(false);
	});

	// The last two cases run in order: the first registers what the second must not see.
	it('lets a test register', () => {
		testLeaf(TEST_KIND);
		expect(isRegistered(TEST_KIND)).toBe(true);
	});

	it('hands the next test none of it, and the built-ins intact', () => {
		expect(isRegistered(TEST_KIND)).toBe(false);
		expect(tryGetBlockKindDescriptor('paragraph')).toBeDefined();
	});
});
