// @vitest-environment jsdom
// The editor's reading of each pinned document against GitHub's own rendering of it: block kinds,
// nesting and inline formats. A divergence is a declared difference (`excuses.ts`) or a known
// finding (`findings.json`, rewritten by `GITHUB_FINDINGS_BLESS=1`); the list shrinks both ways.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { diffGfmOutline, firstDifferingLine, type OutlineDivergence } from './differ';
import { OUTLINE_DECLARATIONS } from './excuses';
import { ANSWERS_DIR, loadPinnedDocuments } from './github-answers';

const FINDINGS = ANSWERS_DIR + 'findings.json';

interface Finding {
	line: string;
	/** The smallest pinned document diverging on this line, then the others. */
	documents: number[];
}

describe('the editor reads every pinned document as GitHub renders it', () => {
	const pinned = loadPinnedDocuments();
	const results = pinned.map(({ id, source, html }) => ({
		id,
		source,
		...diffGfmOutline(source, html)
	}));

	it('diverges only where a declared difference or a known finding says', () => {
		const found = new Map<number, OutlineDivergence>();
		for (const { id, divergence } of results) if (divergence) found.set(id, divergence);
		if (process.env.GITHUB_FINDINGS_BLESS) return bless(found);
		const known = new Map<number, string>();
		for (const { line, documents } of JSON.parse(readFileSync(FINDINGS, 'utf8')) as Finding[]) {
			for (const id of documents) known.set(id, line);
		}
		const unexplained = [...found].filter(
			([id, divergence]) => known.get(id) !== firstDifferingLine(divergence)
		);
		expect(unexplained.map(([id, divergence]) => describeDivergence(id, divergence))).toEqual([]);
		const stopped = [...known.keys()].filter((id) => !found.has(id));
		expect(stopped, 'known findings that no longer diverge: bless them away').toEqual([]);
	});

	// A declaration the pinned set never meets is excusing nothing anyone has checked.
	it('meets every declared difference', () => {
		const met = new Set(results.flatMap(({ declared }) => declared));
		expect(OUTLINE_DECLARATIONS.map(({ name }) => name).filter((name) => !met.has(name))).toEqual(
			[]
		);
	});
});

function describeDivergence(id: number, { input, ours, theirs, at }: OutlineDivergence): string {
	return (
		`document ${id} reads unlike GitHub at outline line ${at + 1}, and no declared difference ` +
		`explains it:\n  document: ${JSON.stringify(input)}\n  ours:   ${ours.join(' / ')}\n` +
		`  github: ${theirs.join(' / ')}\n  first:  ${firstDifferingLine({ input, ours, theirs, at })}`
	);
}

function bless(found: Map<number, OutlineDivergence>): void {
	const groups = new Map<string, { id: number; size: number }[]>();
	for (const [id, divergence] of found) {
		const line = firstDifferingLine(divergence);
		groups.set(line, [...(groups.get(line) ?? []), { id, size: divergence.input.length }]);
	}
	const findings: Finding[] = [...groups]
		.sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))
		.map(([line, documents]) => ({
			line,
			documents: documents.sort((a, b) => a.size - b.size || a.id - b.id).map(({ id }) => id)
		}));
	writeFileSync(FINDINGS, JSON.stringify(findings, null, '\t') + '\n');
}
