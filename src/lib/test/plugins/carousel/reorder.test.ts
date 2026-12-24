import { describe, expect, it } from 'vitest';
import { grammar } from '#lib/plugin.js';
import { carousel } from '#packages/carousel/src/index.js';
import { landsAt, slideMove } from '#packages/carousel/src/reorder.js';

// What a moved slide writes: the document after, and where the slide starts in it.

const [A, B, C] = ['![A](a.png)', '![Bee](bee.png)', '![C](c.png)'];

function move(source: string, from: number, to: number) {
	const doc = grammar([carousel]).parse(source);
	const { writes, at } = slideMove(doc.blocks[0].children, from, to, doc);
	const after = [...writes]
		.reverse()
		.reduce((text, w) => text.slice(0, w.from) + w.text + text.slice(w.to), source);
	return { after, at };
}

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
