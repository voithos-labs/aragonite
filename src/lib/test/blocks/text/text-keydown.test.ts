import { describe, it, expect } from 'vitest';
import { insertHardBreak, insertLiteralTab } from '#lib/components/blocks/text/text-keydown.js';

describe('insertHardBreak', () => {
	it('inserts trailing-backslash + newline at offset', () => {
		const r = insertHardBreak('Hello world\n', 5, '\n');
		expect(r.newRaw).toBe('Hello\\\n world\n');
		expect(r.caretOffset).toBe(7);
	});

	it('inserts at start of line', () => {
		const r = insertHardBreak('abc\n', 0, '\n');
		expect(r.newRaw).toBe('\\\nabc\n');
		expect(r.caretOffset).toBe(2);
	});

	it('gives a mid-display break the block CRLF ending, caret past it', () => {
		const r = insertHardBreak('abc\r\n', 1, '\r\n');
		expect(r.newRaw).toBe('a\\\r\nbc\r\n');
		expect(r.caretOffset).toBe(4);
	});

	it('handles raw with no trailing line ending, breaking in the document ending', () => {
		const r = insertHardBreak('abc', 1, '\n');
		expect(r.newRaw).toBe('a\\\nbc');
		expect(r.caretOffset).toBe(3);
		expect(insertHardBreak('abc', 1, '\r\n').newRaw).toBe('a\\\r\nbc');
	});

	it('at the end of the display, adds no second ending, caret clamped', () => {
		expect(insertHardBreak('Plan\n===\n', 8, '\n')).toEqual({
			newRaw: 'Plan\n===\\\n',
			caretOffset: 9
		});
	});

	it('leaves a setext underline under the title for a break in its middle', () => {
		expect(insertHardBreak('Plan\n===\n', 2, '\n').newRaw).toBe('Pl\\\nan\n===\n');
	});
});

describe('insertLiteralTab', () => {
	it.each([
		[0, '\tfoo', 1],
		[2, 'fo\to', 3],
		[3, 'foo\t', 4]
	])('inserts at offset %i', (offset, text, caretAfter) => {
		expect(insertLiteralTab('foo', offset)).toEqual({ text, caretAfter });
	});
});
