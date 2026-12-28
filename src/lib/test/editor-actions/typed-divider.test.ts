import { describe, it, expect } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import { parse } from '#lib/core/parser.js';
import { createHistoryActions } from '#lib/editor-actions/commit/history.js';
import { makeNestedHarness, makeTopHarness } from '#lib/test/harness/editor-actions.js';

const kinds = (nodes: readonly { kind: string }[]) => nodes.map((n) => n.kind);

describe('typing a divider', () => {
	it.each([
		['--\n', '---\n', '---\n\n\n'],
		['**\n', '***\n', '***\n\n\n'],
		['__\n', '___\n', '___\n\n\n'],
		['--\r\n', '---\r\n', '---\r\n\r\n\r\n']
	])('%j typed on to %j puts an empty line below it', async (source, typed, expected) => {
		const h = makeTopHarness(source);
		const write = h.actions.completeLineOnType(0, typed, 3, 2);
		expect(write.admitted).toBe(true);
		await write;
		expect(serialize(h.deps.doc)).toBe(expected);
		expect(kinds(h.deps.doc.children)).toEqual(['thematicBreak', 'paragraph']);
		expect(kinds(parse(expected).children)).toEqual(['thematicBreak', 'paragraph']);
	});

	it('leaves the block below as it was', async () => {
		const h = makeTopHarness('Before\n\n--\n\nAfter\n');
		await h.actions.completeLineOnType(1, '---\n', 3, 2);
		expect(serialize(h.deps.doc)).toBe('Before\n\n---\n\n\nAfter\n');
	});

	it('one undo brings back the line it was typed on', async () => {
		const h = makeTopHarness('Before\n\n--\n');
		await h.actions.completeLineOnType(1, '---\n', 3, 2);
		await createHistoryActions(h.deps, h.controller).requestUndo();
		expect(serialize(h.deps.doc)).toBe('Before\n\n--\n');
	});

	it('opens the line below inside a quote', async () => {
		const h = makeNestedHarness('> --\n');
		await h.bundle.blockEdit.completeLineOnType(0, '---\n', 3, 2);
		expect(serialize(h.deps.doc)).toBe('> ---\n>\n>\n');
	});

	it.each([
		['Title\n---\n', 9],
		['--\n', 2],
		['---\n', 1]
	])('declines %j with the caret at %i', (text, caret) => {
		const h = makeTopHarness('--\n');
		expect(h.actions.completeLineOnType(0, text, caret, 1).admitted).toBe(false);
	});
});
