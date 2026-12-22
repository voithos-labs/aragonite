/**
 * Compares the editor's readings with a reference: `parseInline` against commonmark.js over a
 * corpus, and the GFM block outline against GitHub's or cmark-gfm's HTML. No try/catch anywhere:
 * a normalizer throw means an unmapped node type, a harness bug that must surface, never be
 * counted as a divergence or a skip.
 */
import { parseInline } from '../../core/inline';
import { gfmEditorOutline, gfmHtmlOutline, type OutlineLine } from './block-outline';
import { explainOutlines, type Outlines } from './excuses';
import { referenceInlineReading, type ReferenceSkip } from './reference';
import { normalizeAragonite, normalizeReference, normalEqual, type NormalNode } from './normalize';

export interface Divergence {
	input: string;
	ours: NormalNode[];
	theirs: NormalNode[];
}

export function diffInput(input: string): Divergence | null {
	const outcome = evaluateInput(input);
	return typeof outcome === 'string' ? null : outcome;
}

export function runDiff(inputs: string[]): {
	divergences: Divergence[];
	skipped: number;
	skippedNotParagraph: number;
	skippedPartialSpan: number;
	compared: number;
} {
	const divergences: Divergence[] = [];
	let skippedNotParagraph = 0;
	let skippedPartialSpan = 0;
	let compared = 0;
	for (const input of inputs) {
		const outcome = evaluateInput(input);
		if (outcome === 'not-single-paragraph') {
			skippedNotParagraph++;
			continue;
		}
		if (outcome === 'partial-span') {
			skippedPartialSpan++;
			continue;
		}
		compared++;
		if (outcome !== 'equal') divergences.push(outcome);
	}
	return {
		divergences,
		skipped: skippedNotParagraph + skippedPartialSpan,
		skippedNotParagraph,
		skippedPartialSpan,
		compared
	};
}

// ── GFM outline ──────────────────────────────────────────────────────────────

export interface OutlineDivergence {
	input: string;
	ours: string[];
	theirs: string[];
	/** The first line at which the two differ, past every declared difference. */
	at: number;
}

export interface OutlineReading {
	declared: string[];
	divergence: OutlineDivergence | null;
	/** The renderer's outline as read, before any declaration rewrote it. */
	theirs: OutlineLine[];
	/** Both outlines once every declared difference met was rewritten, the editor's nodes kept. */
	explained: Outlines;
}

/** The editor's reading of `input` against the HTML a GFM renderer gave for it: the declared
 *  differences it met, and the divergence none of them explains, if any. */
export function diffGfmOutline(
	input: string,
	html: string,
	read: (line: string) => string = (line) => line
): OutlineReading {
	return diffOutlines(
		input,
		gfmHtmlOutline(html).map((entry) => ({ line: read(entry.line) })),
		read
	);
}

/** As {@link diffGfmOutline}, against an outline already read. */
export function diffOutlines(
	input: string,
	theirs: OutlineLine[],
	read: (line: string) => string = (line) => line
): OutlineReading {
	const ours = gfmEditorOutline(input).map((entry) => ({ ...entry, line: read(entry.line) }));
	const { declared, outlines, at } = explainOutlines({ ours, theirs });
	const reading = { declared, theirs, explained: outlines };
	if (at === -1) return { ...reading, divergence: null };
	return {
		...reading,
		divergence: {
			input,
			ours: outlines.ours.map(({ line }) => line),
			theirs: outlines.theirs.map(({ line }) => line),
			at
		}
	};
}

/** The first line the two outlines differ on, as `ours ≠ theirs`: what groups a divergence. */
export function firstDifferingLine({ ours, theirs, at }: OutlineDivergence): string {
	return `${ours[at]?.trim() ?? '(none)'}  ≠  ${theirs[at]?.trim() ?? '(none)'}`;
}

// ── Internal ─────────────────────────────────────────────────────────────────

function evaluateInput(input: string): ReferenceSkip | 'equal' | Divergence {
	const reading = referenceInlineReading(input);
	if ('skip' in reading) return reading.skip;
	const theirs = normalizeReference(reading.nodes);
	// No resolver: the reference wrapper skips every input whose parse consumed a refmap entry,
	// so a resolver would never fire here.
	const ours = normalizeAragonite(parseInline(input, 0, input.length), input);
	return normalEqual(ours, theirs) ? 'equal' : { input, ours, theirs };
}
