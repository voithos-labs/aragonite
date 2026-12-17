// The stranded-break question costs a keystroke only its text's last bytes: unless a leaf's text
// ends on a backslash after the write, the bytes before it are never joined.
// Miss-analysis: the keystroke cost rows count parses, sibling reads and joins of other blocks; the
// fix-up joining the written block's own bytes on every key passed them all.
import { describe, it, expect } from 'vitest';
import { strandedBreaks } from '#lib/tree-operations/stranded-breaks.js';
import { changesBetween } from '#lib/tree-operations/byte-changes.js';
import { parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';

/** `bytes` with every method and read intact, counting each `+` that joins it. */
function countingJoins(bytes: string): { raw: string; joins: () => number } {
	let joins = 0;
	const raw = new Proxy(new String(bytes), {
		get(_target, key) {
			if (key === Symbol.toPrimitive)
				return (hint: string) => {
					if (hint === 'default') joins++;
					return bytes;
				};
			const value = (bytes as unknown as Record<PropertyKey, unknown>)[key];
			return typeof value === 'function' ? value.bind(bytes) : value;
		}
	});
	return { raw: raw as unknown as string, joins: () => joins };
}

describe('a keystroke in a paragraph holding a hard break', () => {
	it('joins none of the bytes before it', () => {
		const [was] = parse('ab\\\ncd\n').children;
		const counted = countingJoins(was.raw);
		const found = strandedBreaks(
			[{ ...was, raw: counted.raw }],
			parse('ab\\\ncdQ\n').children,
			changesBetween
		);
		expect(found).toEqual([]);
		expect(counted.joins()).toBe(0);
	});
});
