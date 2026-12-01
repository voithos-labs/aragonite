import { describe, it, expect } from 'vitest';
import { parseInline } from '#lib';
import fc from 'fast-check';
import { handlerGrammar } from '#lib/test/harness/inline-handlers.js';
import { arbInlineSource } from '../../invariants/arbitraries/inline';
import { freshOrFixedSeed } from '../../invariants/arbitraries/property-seed';

// Plugin-trigger tokens interleaved with adversarial content: arbInlineSource alone rarely
// emits `[^` (rules.md: a generator that cannot produce the bug class proves nothing), and a
// claim on `!` makes plain `!` prose a range the parse must read.
const ladderToken = fc.constantFrom(
	'[^1]',
	'[^',
	'[^note]',
	':',
	'::',
	':smile:',
	'[^x]tail',
	'!',
	'![[',
	'![[a.png]]',
	'![[a]](u)'
);
const arbLadderSource = fc
	.tuple(arbInlineSource, ladderToken, arbInlineSource)
	.map(([before, token, after]) => before + token + after);

const PARAMS = { numRuns: 1000, seed: freshOrFixedSeed(717171) } as const;

const decline = () => null;
const DECLINING = handlerGrammar([
	{ kind: 'colon', prefix: ':', recognizer: decline },
	{ kind: 'note', prefix: '[^', recognizer: decline },
	{ kind: 'embed', prefix: '![[', recognizer: decline }
]);

describe('claims that all decline leave parseInline byte-identical', () => {
	it('bare-`:`, `[^`-prefix and `![[`-prefix decliners never perturb the scan output', () => {
		fc.assert(
			fc.property(arbLadderSource, (source) => {
				const clean = parseInline(source, 0, source.length);
				expect(parseInline(source, 0, source.length, undefined, DECLINING)).toEqual(clean);
			}),
			PARAMS
		);
	});
});
