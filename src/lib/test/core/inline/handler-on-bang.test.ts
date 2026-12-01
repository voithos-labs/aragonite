import { describe, expect, it } from 'vitest';
import type { InlineNode } from '../../../core/nodes';
import { handlerGrammar, type TestHandler } from '#lib/test/harness/inline-handlers.js';
import {
	assertConstructCoverage,
	assertTotalCoverage,
	scanClean,
	textNode,
	parsed
} from './scan/scan-test-helpers';

// A minimal Obsidian-style embed stand-in. The extension gate is the point: `![[a]](u)`
// is a built-in image with alt `[a]`, so the recognizer, consulted first, must decline it.
const recognizeEmbed: TestHandler['recognizer'] = (raw, pos, end) => {
	if (!raw.startsWith('![[', pos)) return null;
	const close = raw.indexOf(']]', pos + 3);
	if (close < 0 || close + 2 > end) return null;
	const target = raw.slice(pos + 3, close);
	if (!/\.(png|jpg|svg)$/.test(target)) return null;
	return { kind: 'wikiEmbed' as InlineNode['kind'], start: pos, end: close + 2 };
};

const withEmbed = () =>
	handlerGrammar([{ kind: 'embed', prefix: '![[', recognizer: recognizeEmbed }]);

describe('inline priority order: a prefix inline syntax handler on the `!` trigger', () => {
	it('is dormant where no editor lists it: `![[a.png]]` stays plain text', () => {
		const raw = '![[a.png]]';
		expect(parsed(raw, 0, raw.length)).toEqual([textNode(0, 10, raw)]);
	});

	// The plugin handler must be asked before the built-in image reading, which takes `![` as one
	// unit, so a handler asked only after it never sees the trigger.
	it('claims `![[a.png]]` while a built-in image in the same document is untouched', () => {
		const raw = 'see ![[a.png]] and ![alt](u)';
		const nodes = parsed(raw, 0, raw.length, undefined, withEmbed());
		expect(nodes.map((n) => n.kind)).toEqual(['text', 'wikiEmbed', 'text', 'image']);
		expect(nodes[1]).toEqual({ kind: 'wikiEmbed', start: 4, end: 14 });
		expect(nodes[3]).toMatchObject({ kind: 'image', start: 19, end: 28, alt: 'alt', url: 'u' });
	});

	// The overlap case: a decline must leave no trace, so the built-in
	// image reads byte-identical bytes.
	it('declines `![[a]](u)` and the built-in image reads it byte-identically', () => {
		const raw = '![[a]](u)';
		const clean = scanClean(raw);
		expect(clean).toEqual([
			{
				kind: 'image',
				start: 0,
				end: 9,
				children: [textNode(2, 5, '[a]')],
				alt: '[a]',
				url: 'u'
			}
		]);
		expect(parsed(raw, 0, raw.length, undefined, withEmbed())).toEqual(clean);
	});

	// `end` short of `raw.length` puts the closing `]]` outside the range, so
	// the recognizer's range check — not its search — is what declines that row.
	it.each([
		['a bare `!` at end of input', 'hi !', 4],
		['an unclosed `![`', 'a ![b', 5],
		['an unterminated `![[`', 'a ![[b.png', 10],
		['a `![[` whose close falls outside the scan range', 'x ![[b.png]]', 11]
	])('%s parses byte-identically with the claim listed', (_name, raw, end) => {
		const clean = scanClean(raw, end);
		expect(parsed(raw, 0, end, undefined, withEmbed())).toEqual(clean);
	});
});

// `!` is the only built-in character a prefix handler can take that also opens a label, so
// a claim lands among the label's children while the construct must still close over it.
describe('inline priority order: a claiming `!` inline syntax handler inside an open bracket', () => {
	it.each([
		['a link label', '[see ![[b.png]] here](u)', 'link'],
		['an image alt', '![see ![[b.png]] here](u)', 'image']
	])('%s closes over the claimed node and tiles its range', (_name, raw, kind) => {
		const nodes = parsed(raw, 0, raw.length, undefined, withEmbed());
		assertTotalCoverage(nodes, 0, raw.length);
		assertConstructCoverage(nodes);
		expect(nodes).toHaveLength(1);
		expect(nodes[0].kind).toBe(kind);
		expect(nodes[0].children?.some((child) => child.kind === 'wikiEmbed')).toBe(true);
	});

	// The alt text is read back off the raw bytes, so a claimed embed inside it must
	// not rewrite what the built-in image reports.
	it('leaves the image alt reading its raw bytes', () => {
		const raw = '![see ![[b.png]] here](u)';
		expect(parsed(raw, 0, raw.length, undefined, withEmbed())[0]).toMatchObject({
			kind: 'image',
			alt: 'see ![[b.png]] here',
			url: 'u'
		});
	});
});
