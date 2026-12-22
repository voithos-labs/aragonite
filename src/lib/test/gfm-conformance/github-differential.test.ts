// @vitest-environment jsdom
// The editor's reading of each pinned document against GitHub's own rendering of it: block kinds,
// nesting and inline formats. A divergence is a declared difference (`excuses.ts`) or a known
// finding filed under its cause with the editor's whole outline (`findings.json`, rewritten by
// `GITHUB_FINDINGS_BLESS=1`), so a change past the first difference reds too.
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { diffGfmOutline, firstDifferingLine, type OutlineDivergence } from './differ';
import { OUTLINE_DECLARATIONS } from './excuses';
import { classifyFinding } from './finding-classes';
import { ANSWERS_DIR, loadPinnedDocuments } from './github-answers';

const FINDINGS = ANSWERS_DIR + 'findings.json';
const BLESS = 'rerun with GITHUB_FINDINGS_BLESS=1 once the reading is the one you mean';

interface Finding {
	cause: string;
	/** The pinned documents filed under this cause, smallest first, each with the editor's outline. */
	documents: Filed[];
}

interface Filed {
	id: number;
	ours: string;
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
		const known = new Map<number, { cause: string; ours: string }>();
		for (const { cause, documents } of JSON.parse(readFileSync(FINDINGS, 'utf8')) as Finding[]) {
			for (const { id, ours } of documents) known.set(id, { cause, ours });
		}
		const unexplained = [...found].filter(([id, { divergence, cause }]) => {
			const filed = known.get(id);
			return filed?.cause !== cause || filed.ours !== outlineText(divergence);
		});
		const described = unexplained.map(([id, finding]) =>
			describeFinding(id, finding, known.get(id))
		);
		expect(described, `readings no finding covers: ${BLESS}`).toEqual([]);
		const stopped = [...known.keys()].filter((id) => !found.has(id));
		expect(stopped, `known findings that no longer diverge: ${BLESS}`).toEqual([]);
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
	{ divergence, cause }: { divergence: OutlineDivergence; cause: string },
	filed: { cause: string; ours: string } | undefined
): string {
	const { input, theirs, at } = divergence;
	const covered = filed
		? `but its finding was filed as ${filed.cause}, reading ${filed.ours}`
		: 'and no known finding or declared difference covers it';
	return (
		`document ${id} reads unlike GitHub at outline line ${at + 1} (${cause}), ${covered}:\n` +
		`  document: ${JSON.stringify(input)}\n  ours:   ${outlineText(divergence)}\n` +
		`  github: ${theirs.join(' / ')}\n  first:  ${firstDifferingLine(divergence)}`
	);
}

function outlineText({ ours }: OutlineDivergence): string {
	return ours.join(' / ');
}

function bless(found: Map<number, { divergence: OutlineDivergence; cause: string }>): void {
	const causes = new Map<string, { id: number; divergence: OutlineDivergence }[]>();
	for (const [id, { divergence, cause }] of found) {
		causes.set(cause, [...(causes.get(cause) ?? []), { id, divergence }]);
	}
	const size = ({ divergence }: { divergence: OutlineDivergence }) => divergence.input.length;
	const findings: Finding[] = [...causes]
		.sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))
		.map(([cause, documents]) => ({
			cause,
			documents: documents
				.sort((a, b) => size(a) - size(b) || a.id - b.id)
				.map(({ id, divergence }) => ({ id, ours: outlineText(divergence) }))
		}));
	writeFileSync(FINDINGS, JSON.stringify(findings, null, '\t') + '\n');
}
