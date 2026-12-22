// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { arbBlockBoundaryDoc } from '../invariants/arbitraries/block-boundaries';
import { freshOrFixedSeed } from '../invariants/arbitraries/property-seed';
import { gfmHtmlOutline } from './block-outline';
import { cmarkGfmGap, cmarkGfmHtml, outsideCmarkGfmGaps } from './cmark-gfm';
import {
	diffGfmOutline,
	firstDifferingLine,
	type OutlineDivergence,
	type OutlineReading
} from './differ';
import { classifyFinding, UNCLASSIFIED } from './finding-classes';
import {
	ANSWERS_DIR,
	batchDocuments,
	batchFiles,
	joinBatch,
	loadPinnedDocuments
} from './github-answers';

// The runs that need cmark-gfm (Python), started by `scripts/github-differential.mjs`: the wide
// run against cmark-gfm, and the drawing of the pinned set GitHub answers for.

const OUTPUT = 'conformance-results/github-wide.json';
const PIN_SEED = 896;
const WIDE_SEED = 5_000_896;

/** Shapes pinned by hand: a table directly under a line of text, which GFM lets interrupt it, and
 *  one of each declared table difference. */
const HAND_PICKED = [
	'text\n| a | b |\n| - | - |\n| 1 | 2 |\n',
	'text\n| a |\n| - |',
	'> text\n> | a |\n> | - |\n',
	'text\n    a | b\n| - | - |\n',
	'[r]: /u\n| a |\n| - |\n',
	'[r]: /u "t\n| a |\n| - |\nx"\n\nafter\n',
	'a\n|---|\n'
];

describe.skipIf(!process.env.GITHUB_WIDE)('github differential, wide run against cmark-gfm', () => {
	it('agrees with GitHub on the pinned set, but for its known gaps', () => {
		const pinned = loadPinnedDocuments();
		const cmark = cmarkGfmHtml(pinned.map(({ source }) => source));
		const disagreeing = pinned
			.filter(({ html }, i) => outlineText(html) !== outlineText(cmark[i]))
			.map(({ id, source }) => ({ id, source }));
		process.stderr.write(
			`[github-wide] cmark-gfm agrees with GitHub on ${pinned.length - disagreeing.length} of ${pinned.length}\n`
		);
		expect(disagreeing.filter(({ source }) => cmarkGfmGap(source) === undefined)).toEqual([]);
	});

	it('writes every undeclared divergence, filed under its cause', () => {
		const count = Number(process.env.GITHUB_WIDE_COUNT ?? 50000);
		const seed = freshOrFixedSeed(WIDE_SEED);
		process.stderr.write(`[github-wide] ${count} documents, seed ${seed}\n`);
		const documents = fc.sample(arbBlockBoundaryDoc, { numRuns: count, seed });
		const html = cmarkGfmHtml(documents);
		const classes = new Map<string, OutlineDivergence[]>();
		const declared = new Map<string, number>();
		documents.forEach((document, i) => {
			const reading = diffGfmOutline(document, html[i], outsideCmarkGfmGaps);
			for (const name of new Set(reading.declared)) {
				declared.set(name, (declared.get(name) ?? 0) + 1);
			}
			if (reading.divergence === null) return;
			const key = keyOf(document, reading);
			classes.set(key, [...(classes.get(key) ?? []), reading.divergence]);
		});
		const report = {
			seed,
			count,
			diverged: [...classes.values()].reduce((sum, group) => sum + group.length, 0),
			declared: Object.fromEntries(declared),
			classes: [...classes]
				.filter(([key]) => !key.endsWith(UNCLASSIFIED))
				.sort(([, a], [, b]) => b.length - a.length)
				.map(([key, group]) => {
					const smallest = group.reduce((a, b) => (b.input.length < a.input.length ? b : a));
					return { key, count: group.length, smallest, shrunk: shrink(smallest.input, key) };
				}),
			unclassified: [...classes]
				.filter(([key]) => key.endsWith(UNCLASSIFIED))
				.flatMap(([key, group]) =>
					group.map((divergence) => ({ key, line: firstDifferingLine(divergence), divergence }))
				)
		};
		mkdirSync('conformance-results', { recursive: true });
		writeFileSync(OUTPUT, JSON.stringify(report, null, 1) + '\n');
		process.stderr.write(
			`[github-wide] ${report.diverged} diverged: ${report.classes.length} classes, ` +
				`${report.unclassified.length} unclassified\n`
		);
		expect(report.count).toBe(count);
	}, 3_600_000);
});

describe.skipIf(!process.env.GITHUB_PIN)('github differential, drawing the pinned set', () => {
	it('writes batch files whose split renderings cmark-gfm proves exact', () => {
		const count = Number(process.env.GITHUB_PIN_COUNT ?? 800);
		const drawn = [
			...HAND_PICKED,
			...fc.sample(arbBlockBoundaryDoc, { numRuns: count, seed: PIN_SEED })
		];
		const documents = drawn.map((source, i) => ({ id: i + 1, source }));
		expect(documents.filter(({ source }) => source.includes('docsplit'))).toEqual([]);
		const { files, inexact } = batchDocuments(documents, renderAsGitHubServes, 40);
		for (const file of batchFiles()) rmSync(ANSWERS_DIR + file);
		files.forEach((file, i) => {
			writeFileSync(`${ANSWERS_DIR}${String(i + 1).padStart(3, '0')}.md`, joinBatch(file));
		});
		process.stderr.write(
			`[github-pin] ${documents.length} documents in ${files.length} files, ` +
				`${files.filter((file) => file.length === 1).length} alone, inexact ${JSON.stringify(inexact)}\n`
		);
		expect(inexact).toEqual([]);
	}, 600_000);
});

/** cmark-gfm's HTML as an HTML parser reads it, which is how GitHub's sanitizer receives it: a
 *  comment an HTML block left open runs on past its document. */
function renderAsGitHubServes(sources: string[]): string[] {
	return cmarkGfmHtml(sources).map((html) => {
		const root = document.createElement('div');
		root.innerHTML = html;
		return root.innerHTML;
	});
}

function outlineText(html: string): string {
	return gfmHtmlOutline(html)
		.map(({ line }) => outsideCmarkGfmGaps(line))
		.join('\n');
}

/** A divergence's cause, filed apart where cmark-gfm's answer is not GitHub's. */
function keyOf(document: string, reading: OutlineReading): string {
	const gap = cmarkGfmGap(document);
	const cause = classifyFinding({ input: document, reading, read: outsideCmarkGfmGaps });
	return (gap ? `(${gap}) ` : '') + cause;
}

/** The smallest document a cut of code points reaches with `key` still its cause:
 *  halving cuts, each round rendering its candidates in one cmark-gfm call. */
function shrink(document: string, key: string): string {
	let points = [...document];
	let size = Math.ceil(points.length / 2);
	while (size >= 1) {
		const candidates: string[][] = [];
		for (let start = 0; start < points.length; start += size) {
			candidates.push([...points.slice(0, start), ...points.slice(start + size)]);
		}
		const sources = candidates.map((candidate) => candidate.join('')).filter(Boolean);
		const html = cmarkGfmHtml(sources);
		const next = sources.findIndex((source, i) => {
			const reading = diffGfmOutline(source, html[i], outsideCmarkGfmGaps);
			return reading.divergence !== null && keyOf(source, reading) === key;
		});
		if (next === -1) size = size === 1 ? 0 : Math.ceil(size / 2);
		else points = [...sources[next]];
	}
	return points.join('');
}
