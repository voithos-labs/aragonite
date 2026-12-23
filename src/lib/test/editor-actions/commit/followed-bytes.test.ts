// What following a write costs: its changes are worked out once however many follow it, and nothing
// follows while no byte is held.
import { describe, expect, it, vi } from 'vitest';
import type { Document } from '#lib/core/nodes.js';
import { parse } from '#lib/core/parser.js';
import { serialize } from '#lib/core/serializer.js';
import { followChanges, type WriteAndUndo } from '#lib/editor-actions/commit/edit-changes.js';
import { createFollowedBytes } from '#lib/editor-actions/commit/followed-bytes.js';
import { createKeptStarts } from '#lib/editor-actions/commit/kept-starts.js';

function document(source: string) {
	let doc: Document = parse(source);
	const starts = createKeptStarts(
		() => doc,
		() => {},
		(error) => {
			throw error;
		}
	);
	const write = (next: string) =>
		starts.duringWrite(() => {
			doc = parse(next);
			return { touched: null };
		});
	const of = { starts, doc: () => doc, after: () => serialize(doc) };
	return { write, of };
}

describe('followChanges', () => {
	it('works a write out once for every follower of it', () => {
		const { write, of } = document('one\n\ntwo\n');
		const heard: WriteAndUndo[] = [];
		for (let i = 0; i < 2; i++) followChanges(of, (read) => heard.push(read(), read()));
		write('one\n\ntwoX\n');
		expect(heard[0]).toEqual({
			changes: [{ from: 8, to: 8, insert: 'X' }],
			undo: [{ from: 8, to: 9, insert: '' }]
		});
		expect(new Set(heard).size).toBe(1);
		write('one\n\ntwoXY\n');
		expect(new Set(heard).size).toBe(2);
	});
});

describe('followed bytes', () => {
	it('move with every write while one is held, and follow nothing once none is', () => {
		const { write, of } = document('one\n\ntwo\n');
		const follow = vi.fn((heard: Parameters<typeof followChanges>[1]) => followChanges(of, heard));
		const bytes = createFollowedBytes(follow);
		expect([follow.mock.calls.length, of.starts.changesRead()]).toEqual([0, false]);
		const [a, b] = [bytes.hold(1), bytes.hold(6)];
		write('ZZone\n\ntwo\n');
		expect([a.at, b.at, follow.mock.calls.length]).toEqual([3, 8, 1]);
		a.release();
		a.release();
		write('one\n\ntwo\n');
		expect([a.at, b.at, of.starts.changesRead()]).toEqual([3, 6, true]);
		b.release();
		expect(of.starts.changesRead()).toBe(false);
	});
});
