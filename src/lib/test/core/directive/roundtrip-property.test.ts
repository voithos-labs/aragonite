import { describe, expect, it, beforeEach } from 'vitest';
import { directives } from '#lib/components/blocks/directive/directives.js';
import {
	fixtureGrammar,
	parseFixture as parse,
	useFixturePlugins
} from '#lib/test/harness/fixture-grammar.js';
import { roundTripCases } from '#lib/test/harness/round-trip.js';
import { writeContainerRaw } from '#lib/schema/container-writer.js';

beforeEach(() => useFixturePlugins([directives]));

const cases = [
	':::note\nbody\n:::\n',
	':::note  Title\n\n**md** body\n\n:::\n',
	'::::outer\n:::inner\nx\n:::\n::::\n',
	':::unregisteredPlugin\nstill lossless\n:::\n',
	':::note\n:::\n',
	':::wide\nx\n::::\n', // pins closerColonCount capture
	':::bare\nx\n:::', // pins closerNewline capture
	'::leaf\n',
	'::toc\n',
	'::embed some info\n',
	'::note-2 x\n',
	'::note keep  \n' // pins verbatim info bytes
];

describe('directive round-trip property', () => {
	roundTripCases(cases);

	it('opens a well-formed :::name as a directive container, not a paragraph', () => {
		expect(parse(':::x\ny\n:::\n').children[0].kind).toBe('directiveContainer');
	});

	it('opens a :: fence as a single-line directive leaf', () => {
		expect(parse('::leaf\n').children[0].kind).toBe('directiveLeaf');
	});
});

// `serialize` emits `node.raw` verbatim, so the property above passes even if the opener
// mis-captures metadata. This pins that the captured fields reconstruct the same bytes.
describe('directive container rebuild is the opener inverse', () => {
	const containerCases = cases.filter((src) => src.startsWith(':::'));
	for (const src of containerCases) {
		it(`reconstructs ${JSON.stringify(src)} from captured fields`, () => {
			const node = parse(src).children[0];
			const before = node.raw;
			writeContainerRaw(node, fixtureGrammar);
			expect(node.raw).toBe(before);
		});
	}
});
