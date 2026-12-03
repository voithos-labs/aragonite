// G1.284: the predicate holds the find bar's kept matches equal to a fresh scan.
import { describe, expect, it } from 'vitest';
import { checkSearchIndex } from '#lib/invariants/search-index.js';

const at = (path: number[], start: number, end: number) => ({ path, start, end });

describe('checkSearchIndex', () => {
	it('passes kept matches equal to a fresh scan', () => {
		expect(
			checkSearchIndex([at([0], 0, 3), at([2, 0], 4, 7)], [at([0], 0, 3), at([2, 0], 4, 7)])
		).toBeNull();
	});

	it('names the first match that differs, by path and offsets', () => {
		const message = checkSearchIndex(
			[at([0], 0, 3), at([1], 0, 3)],
			[at([0], 0, 3), at([2], 0, 3)]
		)?.message;
		expect(message).toContain('match 1 is [2] 0-3 in the document, kept as [1] 0-3');
	});

	it('names a match the kept list lacks, or one it holds past the document', () => {
		expect(checkSearchIndex([at([0], 0, 3)], [at([0], 0, 3), at([1], 0, 3)])?.message).toContain(
			'match 1 is [1] 0-3 in the document, kept as none'
		);
		expect(checkSearchIndex([at([0], 0, 3), at([1], 0, 3)], [at([0], 0, 3)])?.code).toBe(
			'search-index-current'
		);
	});
});
