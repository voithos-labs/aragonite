import { describe, expect, it } from 'vitest';
import { grammar } from '#lib/plugin.js';
import { carousel } from '#packages/carousel/src/index.js';
import { landsAt, slideMove } from '#packages/carousel/src/reorder.js';

// What a moved slide writes: the document after, and where the slide starts in it.

const [A, B, C] = ['![A](a.png)', '![Bee](bee.png)', '![C](c.png)'];

function move(source: string, from: number, to: number) {
	const doc = grammar([carousel]).parse(source);
	const { writes, at } = slideMove(doc.blocks[0].children, from, to, doc);
	return { after: apply(source, writes), at };
}

const apply = (source: string, writes: { from: number; to: number; text: string }[]) =>
	[...writes]
		.reverse()
		.reduce((text, w) => text.slice(0, w.from) + w.text + text.slice(w.to), source);

const box = (between: string, ...slides: string[]) =>
	`:::carousel T${between}${slides.join(between)}${between}:::\n`;

describe('slideMove', () => {
	it.each([
		['a step on', 0, 1, [B, A, C]],
		['a step back', 2, 1, [A, C, B]],
		['first to last', 0, 2, [B, C, A]],
		['last to first', 2, 0, [C, A, B]]
	])('%s, the slides between shifting over', (_, from, to, order) => {
		for (const between of ['\n\n', '\r\n\r\n']) {
			const { after, at } = move(box(between, A, B, C), from, to);
			expect(after).toBe(box(between, ...order));
			expect(at).toBe(after.indexOf([A, B, C][from]));
		}
	});

	it('leaves the lines between the slides where they stand', () => {
		const source = `:::carousel\n${A}\n\n${B}\n \n${C}\n:::\n`;
		expect(move(source, 0, 2).after).toBe(`:::carousel\n${B}\n\n${C}\n \n${A}\n:::\n`);
	});

	it('moves a slide of several lines whole', () => {
		const lines = 'one\ntwo';
		const { after, at } = move(box('\n\n', A, lines, C), 1, 0);
		expect(after).toBe(box('\n\n', lines, A, C));
		expect(at).toBe(after.indexOf(lines));
	});

	it('keeps two slides with no blank line between them apart', () => {
		// `---` under a picture's line would make a heading of it.
		const { after, at } = move(`:::carousel\n\n---\n${A}\n\n:::\n`, 0, 1);
		const [first, second] = grammar([carousel]).parse(after).blocks[0].children;
		expect([first.text, second.text]).toEqual([`${A}\n`, '---\n']);
		expect(after.slice(at)).toMatch(/^---/);
	});

	// Miss-analysis: the quote row moved one-line pictures, whose only line keeps the quote's mark.
	it.each([
		['a quote', '> ', '>'],
		['a list item', '  ', '']
	])('keeps the marks %s puts on every line of a slide', (_, mark, bare) => {
		const [first, second] = [`one\n${mark}two`, B];
		const source = (...slides: string[]) =>
			`${mark === '> ' ? '' : '- item\n\n'}${mark}:::carousel\n${bare}\n${slides.map((s) => `${mark}${s}\n${bare}\n`).join('')}${mark}:::\n`;
		for (const lines of [(s: string) => s, (s: string) => s.replace(/\n/g, '\r\n')]) {
			const before = lines(source(first, second));
			const doc = grammar([carousel]).parse(before);
			const box = mark === '> ' ? doc.blocks[0].children[0] : doc.blocks[0].children[0].children[1];
			const { writes } = slideMove(box.children, 0, 1, doc);
			expect(apply(before, writes)).toBe(lines(source(second, first)));
		}
	});

	it('parts touching slides in a quote with a line of the quote', () => {
		const source = `> :::carousel\n> # H\n> ${A}\n> :::\n`;
		const doc = grammar([carousel]).parse(source);
		const { writes } = slideMove(doc.blocks[0].children[0].children, 0, 1, doc);
		expect(apply(source, writes)).toBe(`> :::carousel\n> ${A}\n> \n> # H\n> :::\n`);
	});

	it('adds no line beside a blank slide', () => {
		const source = `:::carousel\n\n${A}\n\n\n${B}\n\n:::\n`;
		expect(move(source, 2, 0).after).toBe(`:::carousel\n\n${B}\n\n${A}\n\n\n:::\n`);
	});

	it('moves the last slide of a box nothing closes', () => {
		const source = `:::carousel\n\n${A}\n\n${B}\n\n:::`;
		expect(move(source, 1, 0).after).toBe(`:::carousel\n\n${B}\n\n${A}\n\n:::`);
	});
});

describe('landsAt', () => {
	it.each([
		['before itself', 1, 1, 1],
		['after itself', 1, 2, 1],
		['past the last of three', 0, 3, 2],
		['before the first', 2, 0, 0]
	])('dropped %s', (_, from, slot, index) => {
		expect(landsAt(from, slot)).toBe(index);
	});
});
