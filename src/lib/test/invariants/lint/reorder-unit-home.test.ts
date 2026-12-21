/**
 * Which children of a container move among their siblings is read in `reorder-unit.ts` alone, so
 * every reorder (a key, a menu row, a grip, a drop) keeps a title row in place.
 */

import { describe, it, expect } from 'vitest';
import { collectEditorSources, fileClasses, type SourceFile } from './scan-source';
import { probeFile } from './file-rule';

const HOME = 'src/lib/tree-operations/reorder-unit.ts';
const RULE = `a title row never moves, so ask \`firstMovingChild\` in ${HOME} which children reorder`;

const CODE = 0;

function readsOutsideHome(sources: SourceFile[]): string[] {
	return sources
		.filter((file) => file.relPath !== HOME)
		.flatMap((file) => {
			const classes = fileClasses(file);
			return [...file.code.matchAll(/\.reorderChildren\b/g)]
				.filter((m) => classes[m.index] === CODE)
				.map((m) => `${file.relPath}:${file.code.slice(0, m.index).split('\n').length}`);
		});
}

describe('which children reorder is read in one place', () => {
	const reads = readsOutsideHome(collectEditorSources());

	it('reads a kind’s reorderChildren only in reorder-unit.ts', () => {
		expect(reads, RULE).toEqual([]);
	});

	it('flags a read in code and spares comments, strings, a declaration and the home', () => {
		const flagged = (code: string, relPath = 'src/lib/components/probe.ts') =>
			readsOutsideHome([probeFile({ relPath, code })]).length > 0;
		expect(flagged('if (descriptor.reorderChildren) grip();')).toBe(true);
		expect(flagged('d?.reorderChildren !== undefined')).toBe(true);
		expect(flagged("// d.reorderChildren\nconst s = 'd.reorderChildren';")).toBe(false);
		expect(flagged('const c = { reorderChildren: {} };')).toBe(false);
		expect(flagged('d.reorderChildren;', HOME)).toBe(false);
	});
});
