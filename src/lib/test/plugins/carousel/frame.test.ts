import { describe, expect, it } from 'vitest';
import { frameCap, UNCAPPED, type Claim } from '#packages/carousel/src/frame.js';

// The height a carousel's frame takes from what its slides ask; the reads of a drawn picture are
// held in the browser (`requirements/plugins/carousel-height.md`).

const small = { width: 300, height: 200 };
const wide = { width: 1600, height: 400 };
const HELD = 'max(144px, min(90px, 50cqw))';

describe('frameCap', () => {
	it('is the tallest of the pictures, each at its own height or shrunk to the width', () => {
		expect(frameCap([wide, { width: 200, height: 150 }], UNCAPPED)).toBe(
			'max(144px, min(400px, 25cqw), min(150px, 75cqw))'
		);
	});

	it('names a size once, however many pictures have it', () => {
		expect(frameCap(Array(40).fill(wide), UNCAPPED)).toBe('max(144px, min(400px, 25cqw))');
	});

	const ROWS: [string, Claim[], string][] = [
		['a blank or broken slide asks nothing', ['nothing', wide], 'max(144px, min(400px, 25cqw))'],
		['nothing asked leaves 3:2', ['nothing', 'nothing'], UNCAPPED],
		['no slides leave 3:2', [], UNCAPPED],
		['one still loading holds the height', [small, 'loading'], HELD],
		['text takes 3:2', [small, 'whole'], UNCAPPED],
		['text takes 3:2 with another still loading', ['loading', 'whole'], UNCAPPED]
	];
	it.each(ROWS)('%s', (_, claims, cap) => {
		expect(frameCap(claims, HELD)).toBe(cap);
	});
});
