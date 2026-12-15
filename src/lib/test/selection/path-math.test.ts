import { describe, it, expect } from 'vitest';
import {
	pathHasPrefix,
	isStrictAncestorOf,
	pathsEqual,
	isPathBetween,
	childPaths
} from '../../selection/path-math';
import { asDocPath, extendDocPath, docPathFrom } from '../../core/coordinate-spaces';
import { checkCommitPathAddressable } from '../../invariants/commit-paths';

describe('pathHasPrefix', () => {
	it('returns true when prefix equals path', () => {
		expect(pathHasPrefix([1, 2], [1, 2])).toBe(true);
		expect(pathHasPrefix([], [])).toBe(true);
	});

	it('returns true when prefix is a strict ancestor', () => {
		expect(pathHasPrefix([1, 2, 3], [1, 2])).toBe(true);
		expect(pathHasPrefix([0], [])).toBe(true);
	});

	it('returns false when prefix is longer than path', () => {
		expect(pathHasPrefix([1], [1, 2])).toBe(false);
	});

	it('returns false on first index mismatch', () => {
		expect(pathHasPrefix([1, 3], [1, 2])).toBe(false);
		expect(pathHasPrefix([2], [1])).toBe(false);
	});
});

describe('isStrictAncestorOf', () => {
	it('returns true when ancestor is strict prefix of descendant', () => {
		expect(isStrictAncestorOf([1], [1, 2])).toBe(true);
		expect(isStrictAncestorOf([], [0])).toBe(true);
	});

	it('returns false on equal paths', () => {
		expect(isStrictAncestorOf([1, 2], [1, 2])).toBe(false);
		expect(isStrictAncestorOf([], [])).toBe(false);
	});

	it('returns false when ancestor is longer than descendant', () => {
		expect(isStrictAncestorOf([1, 2], [1])).toBe(false);
	});

	it('returns false when paths diverge', () => {
		expect(isStrictAncestorOf([1], [2, 0])).toBe(false);
	});
});

describe('pathsEqual', () => {
	it('returns true for value-equal paths', () => {
		expect(pathsEqual([1, 2, 3], [1, 2, 3])).toBe(true);
		expect(pathsEqual([], [])).toBe(true);
	});

	it('returns false on length mismatch', () => {
		expect(pathsEqual([1, 2], [1, 2, 0])).toBe(false);
		expect(pathsEqual([1], [])).toBe(false);
	});

	it('returns false on element mismatch', () => {
		expect(pathsEqual([1, 2], [1, 3])).toBe(false);
	});
});

describe('isPathBetween', () => {
	it('returns true strictly between two paths', () => {
		expect(isPathBetween([1], [0], [2])).toBe(true);
		expect(isPathBetween([1, 0], [0], [2])).toBe(true);
		expect(isPathBetween([0, 1], [0, 0], [0, 2])).toBe(true);
	});

	it('returns false at or outside the boundaries', () => {
		expect(isPathBetween([0], [0], [2])).toBe(false);
		expect(isPathBetween([2], [0], [2])).toBe(false);
		expect(isPathBetween([3], [0], [2])).toBe(false);
	});
});

describe('DocPath brand', () => {
	// Checked at compile time only: an unused `@ts-expect-error` is itself an error, so a green
	// `npm run check` proves the commit-path guard takes all three constructors and no bare path.
	it('the commit-path guard rejects an unminted path but accepts every create', () => {
		type GuardPath = Parameters<typeof checkCommitPathAddressable>[1];

		// @ts-expect-error a plain number[] is not a doc-absolute path
		const bare: GuardPath = [0];
		void bare;

		const minted: GuardPath = asDocPath([0]);
		const extended: GuardPath = extendDocPath([0], 1);
		const composed: GuardPath = docPathFrom([0, 1]);
		expect(minted).toEqual([0]);
		expect(extended).toEqual([0, 1]);
		expect(composed).toEqual([0, 1]);
	});
});

// A recomputed container path that reads the same must not hand its children new arrays, or a
// block torn down by the same write recomputes its own path, which Svelte warns about.
describe('childPaths', () => {
	it('hands back the same array while parent and index read the same', () => {
		const pathOf = childPaths();
		const first = pathOf([0], 1);
		expect(pathOf([0], 1)).toBe(first);
		expect(first).toEqual([0, 1]);
	});

	it('hands a new array once the parent or the index reads differently', () => {
		const pathOf = childPaths();
		const first = pathOf([0], 1);
		expect(pathOf([0], 2)).toEqual([0, 2]);
		expect(pathOf([1], 1)).toEqual([1, 1]);
		expect(pathOf([0], 1)).not.toBe(first);
	});
});
