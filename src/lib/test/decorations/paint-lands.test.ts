// Whether an inline widget or a replaced range can render in a block: only in a prose block, and
// only inside its content, whose end is not the raw's (a trailing newline, a setext underline).
// Miss-analysis: these bounds were rows of the whole-document sources' warning alone.
import { describe, it, expect } from 'vitest';
import { parse } from '../../core/parser';
import { inlineWidgetMiss } from '../../decorations/paint-lands';

const [para, rule, code] = parse('one\n\n---\n\n```\ncode\n```\n').children;

describe('inlineWidgetMiss', () => {
	it.each([
		['a thematic break', rule],
		['a fenced code block', code]
	])('answers non-prose for %s', (_, node) => {
		expect(inlineWidgetMiss(node, 0)?.reason).toBe('non-prose');
		expect(inlineWidgetMiss(node, 0, 1)?.reason).toBe('non-prose');
	});

	it('takes a table cell, which applies inline widgets', () => {
		const cell = parse('| a | b |\n| --- | --- |\n| c | d |\n').children[0].children![0]
			.children![0];
		expect(inlineWidgetMiss(cell, 0, 1)).toBeNull();
	});

	it.each([
		['a widget at the content end', 3, undefined, null],
		['a replace over the whole content', 0, 3, null],
		['a widget past the content', 4, undefined, 3],
		['a replace over the trailing newline', 0, 4, 3],
		['an empty replace', 2, 2, 3],
		['an inverted replace', 3, 1, 3]
	])('measures %s against the content, not the raw', (_, start, end, contentEnd) => {
		const miss = inlineWidgetMiss(para, start, end);
		expect(miss && miss.contentEnd).toBe(contentEnd);
	});

	it("stops a setext heading's content before its underline", () => {
		const setext = parse('head\n====\n').children[0];
		expect(inlineWidgetMiss(setext, 0, 4)).toBeNull();
		expect(inlineWidgetMiss(setext, 0, 6)).toEqual({ reason: 'past-content', contentEnd: 4 });
	});
});
