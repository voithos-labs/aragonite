// @vitest-environment jsdom
// Miss-analysis: every live row whose range cuts a format run held its text on one line or at the
// top level, where the source spells the block's text as the block does.
import { describe, expect, it } from 'vitest';
import { copyRange } from '#lib/range-edit/edit-range.js';
import { rangeOf, unmark } from './named-rows';
import { checkHost } from './test-host';

const crlf = (text: string) => text.replace(/\n/g, '\r\n');

describe('a live copy cutting a run whose text runs over several lines of a container', () => {
	it.each([
		['ending in it, in an item', '- ⟦a\n- **b\n  c⟧ d**\n', '- a\n- **b\n  c**'],
		['ending at its text’s end, in an item', '- ⟦a\n- **b\n  c⟧**\n', '- a\n- **b\n  c**'],
		['ending in it, in a quote', '⟦a\n\n> b **c\n> d⟧ e**\n', 'a\n\n> b **c\n> d**'],
		['starting in it, in a quote', '> a **b⟦c\n> d** e\n\nf⟧\n', '> **c\n> d** e\n\nf'],
		['starting in it, in an item', '- a **b⟦c\n  d** e\n- f⟧\n', '- **c\n  d** e\n- f'],
		['ending in it, below a tab', '- ⟦a\n\n\t**b\n\tc⟧ d**\n', 'a\n\n\t**b\n\tc**'],
		['ending in it, at the top level', '⟦a\n\n**b\nc⟧ d**\n', 'a\n\n**b\nc**']
	])('%s', (_name, marked, copy) => {
		for (const eol of [(text: string) => text, crlf]) {
			const source = eol(marked);
			const { clipboard } = copyRange(unmark(source), rangeOf(source), 'live', checkHost());
			expect(clipboard).toBe(eol(copy));
		}
	});

	it('leaves its bytes as they stand in source mode', () => {
		const marked = '- ⟦a\n- **b\n  c⟧ d**\n';
		const { clipboard } = copyRange(unmark(marked), rangeOf(marked), 'source', checkHost());
		expect(clipboard).toBe('- a\n- **b\n  c');
	});
});
