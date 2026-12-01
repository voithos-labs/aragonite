// @vitest-environment node
// Every maker refuses a malformed name as the type is made, before an editor ever lists it.
// Miss-analysis: the name rows went with `declarePluginKind`; only `inline()` kept one.
import { describe, expect, it } from 'vitest';
import { container, fencedBlock, inline, lineBlock, mark, markerPair } from '#lib/plugin.js';

const common = { label: 'Demo', insert: { none: 'a test block type' } } as const;
const MARKED = { shape: 'marked', first: '%> ', rest: '%> ', reads: /^%> ?/, lazy: true } as const;
const side = (prefix: string) => ({ prefix, match: new RegExp(`\\${prefix[0]}x`) });

const makers: Record<string, (name: string) => unknown> = {
	lineBlock: (name) => lineBlock({ ...common, name, match: /^%%(?<text>.*)$/, sample: '%%x' }),
	fencedBlock: (name) =>
		fencedBlock({ ...common, name, fence: { info: 'demo' }, sample: '```demo\nx\n```' }),
	container: (name) => container({ ...common, name, lines: MARKED, sample: '%> x' }),
	inline: (name) => inline({ name, label: 'Demo', prefix: '%%', match: /%%x/, sample: 'a %%x' }),
	mark: (name) => mark({ name, label: 'Demo', marker: '==', sample: 'a ==b== c' }),
	markerPair: (name) =>
		markerPair({ name, label: 'Demo', open: side('{>'), close: side('{<'), sample: 'a {>x}b{<x}' })
};

describe('a maker checks the name it is given', () => {
	for (const [maker, make] of Object.entries(makers)) {
		it(`${maker} refuses a malformed name`, () => {
			for (const bad of ['', 'Has Space', '1leading', 'UpperFirst']) {
				expect(() => make(bad), bad).toThrow(/invalid name/);
			}
		});
	}
});
