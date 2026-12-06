import { describe, it, expect } from 'vitest';
import { pathKey } from '#lib/decorations/buckets.js';

describe('path keys', () => {
	it('keeps sibling and prefix-adjacent paths distinct', () => {
		// [1,2] against [12]: a path key with no separator would make them the same.
		const keys = [[1], [1, 2], [12], [1, 2, 0]].map(pathKey);
		expect(new Set(keys).size).toBe(keys.length);
	});
});
