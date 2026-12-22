import { describe, expect, it } from 'vitest';
import { grammar } from '#lib/plugin.js';
import { carousel } from '#packages/carousel/src/index.js';
import {
	isEmpty,
	isPicture,
	slideAt,
	slideHolding,
	stepTarget
} from '#packages/carousel/src/strip.js';
import { ungrouped } from '#packages/carousel/src/ungroup.js';

// The carousel's plain reads: the slide a scroll shows, a step's target, the slide a byte is in,
// and what Ungroup writes.

const box = (source: string) => grammar([carousel]).parse(source).blocks[0];

describe('slideAt', () => {
	it.each([
		[0, 0],
		[429, 0],
		[430, 1],
		[860, 1],
		[1720, 2],
		[9000, 2]
	])('scroll %i of three 860-wide slides shows slide %i', (left, slide) => {
		expect(slideAt(left, 860, 3)).toBe(slide);
	});

	it('reads slide 0 with no slides or no width yet', () => {
		expect(slideAt(500, 860, 0)).toBe(0);
		expect(slideAt(500, 0, 3)).toBe(0);
	});
});

describe('stepTarget', () => {
	it.each([
		['next', 0, 1, 1],
		['previous at the first', 0, -1, 0],
		['next at the last', 2, 1, 2],
		['a dot two ahead', 0, 2, 2],
		['a dot back past the start', 1, -5, 0]
	])('%s', (_, shown, by, target) => {
		expect(stepTarget(shown, by, 3)).toBe(target);
	});
});

describe('slideHolding', () => {
	const source = ':::carousel T\n\n![A](a.png)\n\n![B](b.png)\n\n:::\n';
	const slides = () => box(source).children;
	const a = source.indexOf('![A]');
	const b = source.indexOf('![B]');

	it('finds the slide a byte sits in, its line ending included', () => {
		expect(slideHolding(slides(), a)).toBe(0);
		expect(slideHolding(slides(), b - 2)).toBe(0);
		expect(slideHolding(slides(), b + 3)).toBe(1);
	});

	it('gives the byte where one slide ends and the next starts to the next', () => {
		const touching = [
			{ from: 0, to: 5 },
			{ from: 5, to: 9 }
		];
		expect(slideHolding(touching, 5)).toBe(1);
	});

	it('finds none on the blank line between two slides or outside them', () => {
		expect(slideHolding(slides(), b - 1)).toBe(-1);
		expect(slideHolding(slides(), 0)).toBe(-1);
		expect(slideHolding(slides(), source.length)).toBe(-1);
	});
});

describe('isEmpty and isPicture', () => {
	it('reads a box whose children hold no text as empty', () => {
		expect(isEmpty(box(':::carousel\n\n:::\n'))).toBe(true);
		expect(isEmpty(box(':::carousel T\n:::\n'))).toBe(true);
		expect(isEmpty(box(':::carousel\n\n![A](a.png)\n\n:::\n'))).toBe(false);
		expect(isEmpty(box(':::carousel\n\nwords\n\n:::\n'))).toBe(false);
	});

	it('reads a line of pictures and spaces as a picture, and nothing else', () => {
		const [one, two, words] = box(
			':::carousel\n\n![A](a.png)\n\n![A](a.png) ![B](b.png)\n\n![A](a.png) and text\n\n:::\n'
		).children;
		expect([isPicture(one), isPicture(two), isPicture(words)]).toEqual([true, true, false]);
	});
});

describe('ungrouped', () => {
	it.each([
		[
			'titled',
			':::carousel Hike\n\n![A](a.png)\n\n![B](b.png)\n\n:::\n',
			'Hike\n\n![A](a.png)\n\n![B](b.png)\n'
		],
		['untitled', ':::carousel\n\n![A](a.png)\n\n:::\n', '![A](a.png)\n'],
		['empty, titled', ':::carousel Hike\n\n:::\n', 'Hike\n'],
		['empty, untitled', ':::carousel\n\n:::\n', '']
	])('%s: the title as a paragraph, then the slides as they stand', (_, source, text) => {
		expect(ungrouped(box(source), source).text).toBe(text);
	});

	it('points at the first picture in what it writes', () => {
		const source = ':::carousel Hike\n\n![A](a.png)\n\n:::\n';
		const { text, picture } = ungrouped(box(source), source);
		expect(text.slice(picture!)).toMatch(/^!\[A\]/);
		expect(
			ungrouped(box(':::carousel\n\nwords\n\n:::\n'), ':::carousel\n\nwords\n\n:::\n').picture
		).toBeNull();
	});
});
