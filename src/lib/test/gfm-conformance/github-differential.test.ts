// @vitest-environment jsdom
// The editor's reading of each pinned document against GitHub's own rendering of it: block kinds,
// nesting and inline formats. A divergence is a declared difference (`excuses.ts`) or a known
// finding filed under its cause (`findings.json`, rewritten by `GITHUB_FINDINGS_BLESS=1`); the
// list shrinks both ways.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { diffGfmOutline, firstDifferingLine, type OutlineDivergence } from './differ';
import { OUTLINE_DECLARATIONS } from './excuses';
import { classifyFinding } from './finding-classes';
import { ANSWERS_DIR, loadPinnedDocuments } from './github-answers';

const FINDINGS = ANSWERS_DIR + 'findings.json';

interface Finding {
	cause: string;
	/** The smallest pinned document filed under this cause, then the others. */
	documents: number[];
}

describe('the editor reads every pinned document as GitHub renders it', () => {
	const pinned = loadPinnedDocuments();
	const results = pinned.map(({ id, source, html }) => {
		const reading = diffGfmOutline(source, html);
		const cause = reading.divergence && classifyFinding({ input: source, reading, read: (l) => l });
		return { id, ...reading, cause };
	});

	it('diverges only where a declared difference or a known finding says', () => {
		const found = new Map<number, { divergence: OutlineDivergence; cause: string }>();
		for (const { id, divergence, cause } of results) {
			if (divergence && cause) found.set(id, { divergence, cause });
		}
		if (process.env.GITHUB_FINDINGS_BLESS) return bless(found);
		const known = new Map<number, string>();
		for (const { cause, documents } of JSON.parse(readFileSync(FINDINGS, 'utf8')) as Finding[]) {
			for (const id of documents) known.set(id, cause);
		}
		const unexplained = [...found].filter(([id, { cause }]) => known.get(id) !== cause);
		expect(unexplained.map(([id, finding]) => describeFinding(id, finding))).toEqual([]);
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

function describeFinding(
	id: number,
	{ divergence, cause }: { divergence: OutlineDivergence; cause: string }
): string {
	const { input, ours, theirs, at } = divergence;
	return (
		`document ${id} reads unlike GitHub at outline line ${at + 1} (${cause}), and no known ` +
		`finding or declared difference covers it:\n  document: ${JSON.stringify(input)}\n` +
		`  ours:   ${ours.join(' / ')}\n  github: ${theirs.join(' / ')}\n` +
		`  first:  ${firstDifferingLine(divergence)}`
	);
}

function bless(found: Map<number, { divergence: OutlineDivergence; cause: string }>): void {
	const causes = new Map<string, { id: number; size: number }[]>();
	for (const [id, { divergence, cause }] of found) {
		causes.set(cause, [...(causes.get(cause) ?? []), { id, size: divergence.input.length }]);
	}
	const findings: Finding[] = [...causes]
		.sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))
		.map(([cause, documents]) => ({
			cause,
			documents: documents.sort((a, b) => a.size - b.size || a.id - b.id).map(({ id }) => id)
		}));
	writeFileSync(FINDINGS, JSON.stringify(findings, null, '\t') + '\n');
}
