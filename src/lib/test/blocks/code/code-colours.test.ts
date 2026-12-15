// What a code block colours a repaint with: the exact answer while it fits the budget, else for a
// key in a burst the last answer moved with the edit, the exact one owed until the burst ends.
import { describe, it, expect } from 'vitest';
import {
	COLOUR_BUDGET_MS,
	createCodeColours,
	moveTokens
} from '#lib/components/blocks/code/code-colours.js';
import { RUN_LINES } from '#lib/components/blocks/code/code-body.js';
import type { CodeToken } from '#lib/schema/code-highlighter.js';

const tok = (from: number, to: number, cls = 'k'): CodeToken => ({ from, to, class: cls });
/** A body longer than one run, opening with `head`. */
const long = (head: string) => head + '\n'.repeat(RUN_LINES + 1) + 'z';

describe('moveTokens', () => {
	it('shifts a token after an insertion and keeps one before it', () => {
		// "ab cd" -> "abX cd": the insertion lands after "ab".
		expect(moveTokens([tok(0, 2), tok(3, 5)], 'ab cd', 'abX cd')).toEqual([tok(0, 3), tok(4, 6)]);
	});

	it('a token ending where text is inserted takes it; one starting there moves past it', () => {
		expect(moveTokens([tok(0, 2)], 'ab cd', 'abX cd')).toEqual([tok(0, 3)]);
		expect(moveTokens([tok(3, 5)], 'ab cd', 'ab Xcd')).toEqual([tok(4, 6)]);
	});

	it('a token inside a deletion goes; one across its edge is cut at it', () => {
		// "ab cd ef" -> "ab ef": "cd " removed.
		expect(moveTokens([tok(0, 2), tok(3, 5), tok(6, 8)], 'ab cd ef', 'ab ef')).toEqual([
			tok(0, 2),
			tok(3, 5)
		]);
		expect(moveTokens([tok(1, 4)], 'ab cd ef', 'ab ef')).toEqual([tok(1, 3)]);
	});

	it('keeps nested tokens nested', () => {
		const moved = moveTokens([tok(0, 6, 'outer'), tok(1, 3, 'inner')], 'abcdef', 'aXbcdef');
		expect(moved).toEqual([tok(0, 7, 'outer'), tok(2, 4, 'inner')]);
	});
});

describe('createCodeColours', () => {
	/** A source answering one token per call, each call costing `cost` ms of a fake clock. */
	function source(cost: number) {
		let clock = 0;
		const asked: string[] = [];
		return {
			asked,
			now: () => clock,
			tokens: {
				tokens(body: string) {
					asked.push(body);
					clock += cost;
					return [tok(0, 1)];
				}
			}
		};
	}

	it('asks for exact colours on every key while they fit the budget', () => {
		const s = source(COLOUR_BUDGET_MS / 2);
		const colours = createCodeColours({ tokens: s.tokens, inBurst: () => true, now: s.now });
		colours.colours('ab', 'js');
		colours.colours('abc', 'js');
		expect(s.asked).toEqual(['ab', 'abc']);
		expect(colours.stale()).toBe(false);
	});

	// Miss-analysis: every row priced answers as multiples of the budget, so its number met no
	// evidence, and fences of a few hundred lines moved their colours at half a frame.
	it('an answer of three quarters of a frame stays exact on every key', () => {
		const s = source(12);
		const colours = createCodeColours({ tokens: s.tokens, inBurst: () => true, now: s.now });
		colours.colours(long('ab'), 'js');
		colours.colours(long('Xab'), 'js');
		expect(s.asked).toEqual([long('ab'), long('Xab')]);
		expect(colours.stale()).toBe(false);
	});

	// Miss-analysis: every row priced the first answer like any other, so none saw a cold engine's
	// first answer (12x a warm one at 100 lines) move a fresh page's first burst.
	it('a cold first answer under four frames still asks the next key exactly', () => {
		let clock = 0;
		const asked: string[] = [];
		const costs = [COLOUR_BUDGET_MS * 3, 1, 1];
		const tokens = {
			tokens(body: string) {
				asked.push(body);
				clock += costs[asked.length - 1];
				return [tok(0, 1)];
			}
		};
		const colours = createCodeColours({ tokens, inBurst: () => true, now: () => clock });
		colours.colours(long('ab'), 'js');
		colours.colours(long('Xab'), 'js');
		colours.colours(long('XYab'), 'js');
		expect(asked).toEqual([long('ab'), long('Xab'), long('XYab')]);
	});

	it('past the budget, a key in a burst draws moved colours, the exact ones still to come', () => {
		const s = source(COLOUR_BUDGET_MS * 5);
		const colours = createCodeColours({ tokens: s.tokens, inBurst: () => true, now: s.now });
		colours.colours(long('ab'), 'js');
		expect(colours.colours(long('Xab'), 'js')).toEqual([tok(1, 2)]);
		expect(s.asked).toEqual([long('ab')]);
		expect(colours.stale()).toBe(true);
	});

	it('past the budget, a write outside a burst colours exactly, nothing left to come', () => {
		const s = source(COLOUR_BUDGET_MS * 5);
		let burst = true;
		const colours = createCodeColours({ tokens: s.tokens, inBurst: () => burst, now: s.now });
		colours.colours(long('ab'), 'js');
		colours.colours(long('Xab'), 'js');
		burst = false;
		colours.colours(long('Xab'), 'js');
		expect(s.asked).toEqual([long('ab'), long('Xab')]);
		expect(colours.stale()).toBe(false);
	});

	it('past the budget, a body of one run still colours exactly on every key', () => {
		const s = source(COLOUR_BUDGET_MS * 5);
		const colours = createCodeColours({ tokens: s.tokens, inBurst: () => true, now: s.now });
		colours.colours('ab', 'js');
		colours.colours('Xab', 'js');
		expect(s.asked).toEqual(['ab', 'Xab']);
	});

	it('a new language is asked for exactly, even mid-burst', () => {
		const s = source(COLOUR_BUDGET_MS * 5);
		const colours = createCodeColours({ tokens: s.tokens, inBurst: () => true, now: s.now });
		colours.colours('ab', 'js');
		colours.colours('ab', 'ts');
		expect(s.asked).toEqual(['ab', 'ab']);
	});
});
