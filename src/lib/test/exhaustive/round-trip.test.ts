// Every short string over the Markdown alphabet parses without throwing and serializes back to
// itself byte for byte, with the built-in syntax alone and with the bundled plugins' syntax.
import { expect, it } from 'vitest';
import { parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import { serialize } from '#lib/core/serializer.js';
import { enumerateStrings } from '../gfm-conformance/corpus';
import {
	useAlphabetPlugins,
	BUILT_IN_ROUND_TRIP_LENGTH,
	EXHAUSTIVE_ALPHABET,
	ROUND_TRIP_LENGTH
} from './alphabet';
import { holdToKnownFailures } from './known-failures';
import { DEFINITION } from '#lib/test/harness/footnotes-grammar.js';
import { MATH_BLOCK } from '#lib/test/harness/latex-grammar.js';

function roundTripFailures(maxLength: number): string[] {
	const failures: string[] = [];
	for (const source of enumerateStrings(EXHAUSTIVE_ALPHABET, 1, maxLength)) {
		let read: string;
		try {
			read = serialize(parse(source));
		} catch (error) {
			failures.push(`${JSON.stringify(source)} threw ${String(error)}`);
			continue;
		}
		if (read !== source)
			failures.push(`${JSON.stringify(source)} read back ${JSON.stringify(read)}`);
	}
	return failures;
}

it(`round-trips every string up to length ${BUILT_IN_ROUND_TRIP_LENGTH}, built-in syntax`, () => {
	const failures = roundTripFailures(BUILT_IN_ROUND_TRIP_LENGTH);
	holdToKnownFailures('round-trip built-in', failures, BUILT_IN_ROUND_TRIP_LENGTH);
}, 900_000);

it(`round-trips every string up to length ${ROUND_TRIP_LENGTH}, with the bundled plugins`, () => {
	useAlphabetPlugins();
	const failures = roundTripFailures(ROUND_TRIP_LENGTH);
	holdToKnownFailures('round-trip plugins', failures, ROUND_TRIP_LENGTH);
}, 900_000);

// The plugin rows read the plugins the alphabet lists; a list lost on the way would leave them green.
it('reads with the plugins the alphabet lists', () => {
	useAlphabetPlugins();
	const kinds = parse(':::note\nx\n:::\n\n[^a]: b\n\n$$\nx\n$$\n').children.map((b) => b.kind);
	expect(kinds).toEqual(['admonitions/admonition', DEFINITION, MATH_BLOCK]);
});
