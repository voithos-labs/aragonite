// @vitest-environment jsdom
// Miss-analysis: every remote-write row wrote into an editor with no composition open, so none
// saw a peer's write land in the block an IME was composing in and end the word under it.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { EditorInstance } from '#lib/editor-props.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { createWriteHolds, writeOverWaiting } from '#lib/editor-actions/commit/remote-write.js';
import { docPathFrom } from '#lib/core/coordinate-spaces.js';
import type { ByteChange } from '#lib/tree-operations/byte-changes.js';
import type { DocumentBytes } from '#lib/selection/range-bytes.js';

beforeAll(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	expect(takeDevWarns()).toEqual([]);
});

const PEER = { peer: 'one' };

async function composingIn(source: string, path: number[]) {
	const editor = await mountSettled<EditorTestSurface>({ source, presentationMode: 'source' });
	const el = surfaceAt(editor, path);
	placeCaret(el, 1);
	await editor.settle();
	el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
	return { editor, handle: editor.instance as unknown as EditorInstance, el };
}

describe('a peer write while a word is composed', () => {
	it('waits when it reaches the composing top-level block, with every write after it', async () => {
		const { editor, handle } = await composingIn('one\n\ntwo\n', [1]);
		handle.applyChanges([{ from: 6, to: 6, insert: 'X' }], { origin: PEER });
		handle.applyChanges([{ from: 0, to: 0, insert: 'Y' }], { origin: PEER });
		await editor.settle();
		expect(editor.source()).toBe('one\n\ntwo\n');
	});

	it('lands at once in another top-level block', async () => {
		const { editor, handle } = await composingIn('one\n\ntwo\n', [1]);
		handle.applyChanges([{ from: 0, to: 0, insert: 'Y' }], { origin: PEER });
		await editor.settle();
		expect(editor.source()).toBe('Yone\n\ntwo\n');
	});

	it('waits anywhere in a list while an item of it is composed', async () => {
		const { editor, handle } = await composingIn('- one\n- two\n', [0, 1, 0]);
		handle.applyChanges([{ from: 2, to: 2, insert: 'X' }], { origin: PEER });
		await editor.settle();
		expect(editor.source()).toBe('- one\n- two\n');
	});

	it('lands once a composition that wrote nothing has ended and rendered', async () => {
		const { editor, handle, el } = await composingIn('one\n\ntwo\n', [1]);
		handle.applyChanges([{ from: 6, to: 6, insert: 'X' }], { origin: PEER });
		await editor.settle();
		el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }));
		await editor.settle();
		expect(editor.source()).toBe('one\n\ntXwo\n');
	});
});

/** Bytes whose text block offsets sit at `byteOf`, every record vouched for. */
function stubBytes(byteOf: (path: unknown, offset: number) => number | null): DocumentBytes {
	return {
		source: () => '',
		measured: () => ({ starts: { holding: () => 0 } }) as never,
		layout: () => ({ byteOf }) as never,
		vouch: () => true
	} as unknown as DocumentBytes;
}

describe('writeOverWaiting', () => {
	// The text block `two` starts at byte 5; the word `かん` goes in after `tw` (offset 2).
	function mapped(peer: ByteChange) {
		const holds = createWriteHolds();
		const landed: string[] = [];
		holds.wait({ changes: [peer], land: () => landed.push('peer') });
		const commitSource = vi.fn(async () => true);
		const written = writeOverWaiting(
			{
				holds,
				bytes: stubBytes((_path, offset) => 5 + offset),
				controller: { commitSource }
			},
			{ path: docPathFrom([1]), before: 'two', after: 'twかんo', caret: 4, began: 2 }
		);
		const [splice] = commitSource.mock.calls[0] as unknown as [
			{ changes: ByteChange[]; caret: { at: number } }
		];
		return { written, landed, changes: splice.changes, caret: splice.caret.at };
	}

	it.each([
		['before the word', { from: 5, to: 5, insert: 'XY' }, 9, 11],
		// At a tie the peer's text goes first, as A5 orders positions.
		['at the word', { from: 7, to: 7, insert: 'XY' }, 9, 11],
		['after the word', { from: 8, to: 8, insert: 'XY' }, 7, 9]
	] as const)('lands the peer first, then the word moved past it: %s', (_name, peer, at, caret) => {
		const out = mapped(peer);
		expect(out.written).not.toBeNull();
		expect(out.landed).toEqual(['peer']);
		expect(out.changes).toEqual([{ from: at, to: at, insert: 'かん' }]);
		expect(out.caret).toBe(caret);
	});

	it('writes nothing of its own when no peer change waits', () => {
		const commitSource = vi.fn(async () => true);
		const written = writeOverWaiting(
			{
				holds: createWriteHolds(),
				bytes: stubBytes(() => null),
				controller: { commitSource }
			},
			{ path: docPathFrom([0]), before: 'a', after: 'ab', caret: 2, began: 1 }
		);
		expect(written).toBeNull();
		expect(commitSource).not.toHaveBeenCalled();
	});
});
