// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { parseInline } from '#lib/core/inline/index.js';
import { CONTENT_VISIBILITY, renderedText } from '#lib/core/inline/visibility.js';
import { resolveMarkedInsertion } from '#lib/components/blocks/text/pending-mark-insert.js';
import {
	getInlineConstructPolicy,
	registerInlineConstructPolicy,
	type InlineConstructPolicy,
	type InlineMarkKind
} from '#lib/schema/inline-construct-policy.js';
import { configureEditorEnv } from '@voithos-labs/aragonite/dev-checks';
import { registerAsCore } from '#lib/schema/plugin-registry.js';
import { takeDevWarnsOf } from '../../support/warn-gate';
import type { InlineNode } from '#lib/core/nodes.js';
import { renderOptions } from '../../harness/fixture-grammar';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';

// The bytes a pending toggle turns the next keystroke into; every case reparses the result.
// Miss-analysis: fixtures held one word, and a hand-written scan read an autolink's `<>` as text.

function insert(
	display: string,
	caret: number,
	text: string,
	marks: InlineMarkKind[]
): { raw: string; caret: number } | null {
	return resolveMarkedInsertion(
		display,
		caret,
		text,
		new Set(marks),
		parseInline(display, 0, display.length),
		fixtureReading()
	);
}

/** The construct kinds the parser puts around `probe` in the rewritten bytes. */
function kindsAround(raw: string, probe: string): string[] {
	const at = raw.indexOf(probe);
	const found: string[] = [];
	const visit = (nodes: InlineNode[]): void => {
		for (const node of nodes) {
			if (node.start <= at && at + probe.length <= node.end) {
				if (node.kind !== 'text') found.push(node.kind);
				if (node.children) visit(node.children);
			}
		}
	};
	visit(parseInline(raw, 0, raw.length));
	return found;
}

/** What the user sees, asked of the renderer. A hand-written scan would count an angle autolink's
 *  `<` and `>` as content, so it could not see them appear on screen. */
function visibleText(raw: string): string {
	return renderedText(parseInline(raw, 0, raw.length), raw, CONTENT_VISIBILITY, renderOptions());
}

describe('applying a mark the chain does not carry', () => {
	it('wraps the insertion and lands the caret inside the pair', () => {
		expect(insert('ab', 2, 'X', ['strong'])).toEqual({ raw: 'ab**X**', caret: 5 });
		expect(kindsAround('ab**X**', 'X')).toEqual(['strong']);
	});

	it('two marks nest into one run, whatever order the chords arrived in', () => {
		const both = insert('', 0, 'X', ['strong', 'emphasis']);
		expect(both).toEqual({ raw: '***X***', caret: 4 });
		expect(kindsAround('***X***', 'X')).toEqual(['emphasis', 'strong']);
	});

	it('wraps inside a construct it does not mark, so a link keeps its text', () => {
		expect(insert('[ab](u)', 3, 'X', ['strong'])).toEqual({ raw: '[ab**X**](u)', caret: 6 });
		expect(kindsAround('[ab**X**](u)', 'X')).toEqual(['link', 'strong']);
	});

	// A caret already inside emphasis, toggling strong on: emphasis is untouched, strong is new.
	it('adds a mark alongside one the chain already carries', () => {
		expect(insert('*ab*', 3, 'X', ['strong'])).toEqual({ raw: '*ab**X***', caret: 6 });
		expect(kindsAround('*ab**X***', 'X')).toEqual(['emphasis', 'strong']);
	});

	it('declines when the marks name nothing to do', () => {
		expect(insert('ab', 1, 'X', [])).toBeNull();
		expect(insert('ab', 1, '', ['strong'])).toBeNull();
	});
});

describe('removing a mark the chain carries', () => {
	// Strictly inside: the construct closes before the byte and reopens after it, so the
	// insertion is the only unmarked text in the run.
	it('splits the construct close-and-reopen at an interior caret', () => {
		expect(insert('**ab**', 3, 'X', ['strong'])).toEqual({ raw: '**a**X**b**', caret: 6 });
		expect(kindsAround('**a**X**b**', 'X')).toEqual([]);
		expect(kindsAround('**a**X**b**', 'a')).toEqual(['strong']);
		expect(kindsAround('**a**X**b**', 'b')).toEqual(['strong']);
	});

	// At a content edge the split's near half would be empty, and an empty pair is exactly
	// the invisible `****` live mode must never write: step outside the run instead.
	it('steps past the closer at the trailing content edge', () => {
		expect(insert('**ab**', 4, 'X', ['strong'])).toEqual({ raw: '**ab**X', caret: 7 });
		expect(kindsAround('**ab**X', 'X')).toEqual([]);
	});

	it('steps before the opener at the leading content edge', () => {
		expect(insert('**ab**', 2, 'X', ['strong'])).toEqual({ raw: 'X**ab**', caret: 1 });
		expect(kindsAround('X**ab**', 'X')).toEqual([]);
	});

	it('leaves surrounding text outside the construct untouched', () => {
		expect(insert('hi **ab** yo', 6, 'X', ['strong'])).toEqual({
			raw: 'hi **a**X**b** yo',
			caret: 9
		});
	});

	// `***ab***` is emphasis around strong; bytes cannot leave the outer construct while staying
	// in the inner one, so the kind the user kept is written again around the payload.
	it('escapes the inner construct with the outer one and re-declares what was kept', () => {
		const result = insert('***ab***', 4, 'X', ['emphasis']);
		expect(result?.raw).toBe('***a*****X*****b***');
		expect(kindsAround(result!.raw, 'X')).toEqual(['strong']);
		expect(kindsAround(result!.raw, 'a')).toEqual(['emphasis', 'strong']);
	});

	it('removing both kinds at once leaves the insertion plain', () => {
		const result = insert('***ab***', 4, 'X', ['emphasis', 'strong']);
		expect(result?.raw).toBe('***a***X***b***');
		expect(kindsAround(result!.raw, 'X')).toEqual([]);
	});

	// The escape reaches only as far out as the removed kind: at the inner pair's leading
	// content edge the byte steps outside strong and stays inside the emphasis around it.
	it('escapes only the removed construct, not the one wrapping it', () => {
		expect(insert('***ab***', 3, 'X', ['strong'])).toEqual({ raw: '*X**ab***', caret: 2 });
		expect(kindsAround('*X**ab***', 'X')).toEqual(['emphasis']);
	});

	// A removal and an application at once: the byte leaves bold and arrives italic.
	it('removes one kind and applies another in the same insertion', () => {
		const result = insert('**ab**', 4, 'X', ['strong', 'emphasis']);
		expect(result).toEqual({ raw: '**ab***X*', caret: 8 });
		expect(kindsAround('**ab***X*', 'X')).toEqual(['emphasis']);
	});
});

// Close, insert, reopen is legal only where CommonMark reads it back, so the resolver checks the
// bytes, the construct chain around the insertion, and whether a delimiter became visible.
describe('a candidate that would not parse back is not written', () => {
	const spaceCases: [string, number, string][] = [
		['before the space', 7, 'X**hello world**'],
		['after the space', 8, '**hello world**X']
	];
	for (const [where, caret, expected] of spaceCases) {
		it(`un-bolding ${where} of "hello world" steps outside instead of splitting`, () => {
			const result = insert('**hello world**', caret, 'X', ['strong']);
			// The split candidate would have been `**hello**X** world**`, whose closing run is not
			// left-flanking before a space: it renders `helloX** world**`, stars and all.
			expect(result?.raw).toBe(expected);
			expect(kindsAround(result!.raw, 'X')).toEqual([]);
			expect(visibleText(result!.raw)).toBe(caret === 7 ? 'Xhello world' : 'hello worldX');
		});
	}

	it('un-bolding between nested emphasis leaves the byte emphasized, never more formatted', () => {
		const result = insert('**a*b*c**', 5, 'X', ['strong']);
		expect(result?.raw).toBe('**a*b*c***X*');
		expect(kindsAround(result!.raw, 'X')).toEqual(['emphasis']);
		expect(visibleText(result!.raw)).toBe('abcX');
	});

	it('un-emphasizing around a nested strong leaves the byte strong only', () => {
		const result = insert('*a **b** c*', 6, 'X', ['emphasis']);
		expect(result?.raw).toBe('*a **b** c***X**');
		expect(kindsAround(result!.raw, 'X')).toEqual(['strong']);
		expect(visibleText(result!.raw)).toBe('a b cX');
	});

	// Cutting the link open puts the byte outside the link it was typed in, and stepping outside
	// the bold does too, so no candidate parses as asked.
	it('declines rather than splice a delimiter inside link text', () => {
		expect(insert('**[ab](u)**', 4, 'X', ['strong'])).toBeNull();
	});

	// A code span's content is verbatim, so a mark applied inside one can only ever be literal.
	it('declines rather than splice a delimiter inside a code span', () => {
		expect(insert('a `code` b', 6, 'X', ['strong'])).toBeNull();
	});

	// The other direction is expressible: escaping the strong steps outside it, and the code span
	// the caret sat in is reopened around the byte instead of being spent.
	it('escaping a mark from inside a code span keeps the code', () => {
		const result = insert('**a `c` b**', 6, 'X', ['strong']);
		expect(result?.raw).toBe('**a `c` b**`X`');
		expect(kindsAround(result!.raw, 'X')).toEqual(['inlineCode']);
		expect(visibleText(result!.raw)).toBe('a c bX');
	});

	// `*a*` plus `*X*` is `*a**X*`, whose middle run parses as literal text, so typing the byte
	// plainly is the only outcome that keeps the markers hidden.
	it('declines a wrap whose delimiters would merge with the run beside it', () => {
		expect(insert('*a*', 3, 'X', ['emphasis'])).toBeNull();
		expect(insert('**a**', 5, 'X', ['strong'])).toBeNull();
	});

	it('still wraps beside a run of the other kind, which cannot merge', () => {
		const result = insert('**a**', 5, 'X', ['emphasis']);
		expect(result?.raw).toBe('**a***X*');
		expect(kindsAround(result!.raw, 'X')).toEqual(['emphasis']);
		expect(visibleText(result!.raw)).toBe('aX');
	});

	// Non-ASCII content must not change the answer: this is delimiter arithmetic, not bytes.
	it('answers the same for non-ASCII content', () => {
		const result = insert('**héllo wörld**', 8, 'X', ['strong']);
		expect(result?.raw).toBe('**héllo wörld**X');
		expect(visibleText(result!.raw)).toBe('héllo wörldX');
	});
});

// The chain scan holds a construct whose text is all of it (a bare URL) or that has none (an
// escape) by its strict interior, and an angle autolink by its text.
describe('a construct a mark would cut open is in the chain', () => {
	const ANGLE = 'see <https://example.com> now';

	it('declines a mark applied inside an angle autolink’s URL', () => {
		// The wrap would have been `see <https**X**://example.com> now`, which kills the autolink
		// and shows its `<` and `>`.
		expect(insert(ANGLE, 10, 'X', ['strong'])).toBeNull();
	});

	it('still marks normally on either side of it', () => {
		const before = insert(ANGLE, 4, 'X', ['strong']);
		expect(before?.raw).toBe('see **X**<https://example.com> now');
		expect(kindsAround(before!.raw, 'X')).toEqual(['strong']);
		expect(visibleText(before!.raw)).toBe('see Xhttps://example.com now');

		const after = insert(ANGLE, 25, 'X', ['strong']);
		expect(after?.raw).toBe('see <https://example.com>**X** now');
		expect(visibleText(after!.raw)).toBe('see https://example.comX now');
	});

	// A bare autolink draws no marker, so killing it changes nothing on screen and the render
	// check cannot see it; the chain check refuses, since `intended` carries the link kind.
	it('declines a mark applied inside a bare autolink', () => {
		expect(insert('see https://example.com now', 10, 'X', ['strong'])).toBeNull();
	});

	// A bare URL's text is the whole node, so its edges are ordinary cut points, not inside it.
	it('still marks before a bare autolink', () => {
		const before = insert('see https://example.com now', 4, 'X', ['strong']);
		expect(before?.raw).toBe('see **X**https://example.com now');
		expect(kindsAround(before!.raw, 'X')).toEqual(['strong']);
	});

	it('declines inside an escape and inside a hard break’s run', () => {
		expect(insert('x \\* y', 3, 'X', ['strong'])).toBeNull();
		expect(insert('end  \nnext', 4, 'X', ['strong'])).toBeNull();
	});
});

// A shared delimiter run can rebind under a splice, dropping a construct the other checks pass.
// Miss-analysis: GH #194, the property suite's fixed seed never drew this shape (568150862 does).
describe('a candidate that spends a construct is declined', () => {
	it('declines rather than rebind the strong pairing of a shared underscore run', () => {
		expect(insert(' __foo__', 2, 'X', ['emphasis'])).toBeNull();
	});
});

// Miss-analysis: pending marks asked the edge column whether a cut may close and reopen a run, and
// every built-in row answers the edge and split columns alike, so no case told them apart.
describe('the row’s split column decides whether a pending mark cuts a run open', () => {
	function withStrongRow(row: InlineConstructPolicy, body: () => void): void {
		const original = getInlineConstructPolicy('strong')!;
		// The editor re-registering its own row on a dev server replaces it, the one way to swap a
		// built-in in place.
		configureEditorEnv({ isDev: true, isTest: false });
		registerAsCore(() => registerInlineConstructPolicy('strong', row));
		try {
			body();
		} finally {
			registerAsCore(() => registerInlineConstructPolicy('strong', original));
			takeDevWarnsOf('registry');
		}
	}

	it('steps outside a run whose row leaves a cut plain, whatever its edge', () => {
		const strong = getInlineConstructPolicy('strong')!;
		withStrongRow({ ...strong, splitBehavior: 'plain' }, () => {
			expect(insert('**ab**', 3, 'X', ['strong'])).toEqual({ raw: 'X**ab**', caret: 1 });
		});
	});

	it('cuts open a run whose row closes and reopens it, whatever its edge', () => {
		const strong = getInlineConstructPolicy('strong')!;
		withStrongRow({ ...strong, edgeAffinity: 'never-extend' }, () => {
			expect(insert('**ab**', 3, 'X', ['strong'])).toEqual({ raw: '**a**X**b**', caret: 6 });
		});
	});
});
