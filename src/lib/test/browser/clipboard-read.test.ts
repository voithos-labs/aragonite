// @vitest-environment jsdom
// One paste is one clipboard read: every type the event carries, its text with LF line endings, and
// the editor's own entry by its type, or from memory where the clipboard hands over the text alone.
// Miss-analysis: nothing read the own entry back, so its text match was never run against a
// clipboard whose line endings the system rewrote.
import { describe, expect, it, vi } from 'vitest';
import {
	OWN_CLIPBOARD_TYPE,
	readClipboard,
	readPasteEvent,
	scriptedClip,
	writeClipboardEvent
} from '#lib/browser/clipboard.js';
import { StubDataTransfer } from '#lib/test/harness/clipboard-events.js';

const event = (payload: Record<string, string>) =>
	({ clipboardData: new StubDataTransfer(payload) }) as unknown as ClipboardEvent;

describe('a paste event’s read', () => {
	it('takes every type, and its text with LF line endings', () => {
		const read = readPasteEvent(event({ 'text/plain': 'a\r\nb', 'text/html': '<p>a</p>' }));
		expect(read.text).toBe('a\nb');
		expect(read.types).toEqual({ 'text/plain': 'a\r\nb', 'text/html': '<p>a</p>' });
		expect(read.plain).toBe(false);
	});

	it('carries the editor’s own entry by its type', () => {
		const read = readPasteEvent(event({ 'text/plain': 'zzz', [OWN_CLIPBOARD_TYPE]: 'entry' }));
		expect(read.own).toBe('entry');
	});

	it('finds the entry in memory by text whose line endings the system rewrote', () => {
		writeClipboardEvent(event({}), { text: 'one\ntwo', own: 'kept' });
		expect(readPasteEvent(event({ 'text/plain': 'one\r\ntwo' })).own).toBe('kept');
		expect(readPasteEvent(event({ 'text/plain': 'one\ntwo!' })).own).toBeUndefined();
	});

	it('says plain where the chord did', () => {
		expect(readPasteEvent(event({ 'text/plain': 'x' }), true).plain).toBe(true);
	});
});

it('text a caller hands over carries no entry, whatever the clipboard last held', () => {
	writeClipboardEvent(event({}), { text: 'same', own: 'kept' });
	expect(scriptedClip('same', true).own).toBeUndefined();
});

// Miss-analysis: the menu's read had no unit row, and every e2e row seeded text alone, so a read
// that dropped the clipboard's picture looked whole.
describe('a menu’s read of the system clipboard', () => {
	/** A clipboard holding `entries` (a string per type, a Blob for a picture) through `read`;
	 *  `readText` counts as a second read. */
	function seed(entries: Record<string, string | Blob> | Error, withRead = true) {
		const readText = vi.fn(async () =>
			String(entries instanceof Error ? '' : entries['text/plain'])
		);
		const item = () => ({
			types: Object.keys(entries),
			getType: async (type: string) => new Blob([(entries as Record<string, Blob>)[type]])
		});
		const read = vi.fn(async () => {
			if (entries instanceof Error) throw entries;
			return [item()];
		});
		const clipboard = withRead ? { read, readText } : { readText };
		Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
		return { read, readText };
	}
	const png = () => new Blob([new Uint8Array([137, 80])], { type: 'image/png' });

	it('takes every text type and every picture in one read, as a paste event of them', async () => {
		const reads = seed({ 'text/plain': 'a\r\nb', 'text/html': '<p>a</p>', 'image/png': png() });
		const read = (await readClipboard())!;
		expect(read.text).toBe('a\nb');
		expect(read.types).toEqual({ 'text/plain': 'a\r\nb', 'text/html': '<p>a</p>' });
		expect(read.files.map((file) => [file.name, file.type])).toEqual([['image.png', 'image/png']]);
		expect([reads.read.mock.calls.length, reads.readText.mock.calls.length]).toEqual([1, 0]);
	});

	it('takes the text alone for plain text', async () => {
		seed({ 'text/plain': 'a', 'text/html': '<p>a</p>', 'image/png': png() });
		const read = (await readClipboard(true))!;
		expect([read.plain, read.types, read.files]).toEqual([true, { 'text/plain': 'a' }, []]);
	});

	it('answers null for a refused read, and asks no second time', async () => {
		const reads = seed(new DOMException('denied', 'NotAllowedError'));
		expect(await readClipboard()).toBeNull();
		expect([reads.read.mock.calls.length, reads.readText.mock.calls.length]).toEqual([1, 0]);
	});

	it('reads the text where the browser has no read()', async () => {
		seed({ 'text/plain': 'one' }, false);
		expect((await readClipboard())!.text).toBe('one');
	});

	it('carries the editor’s own entry by its text', async () => {
		writeClipboardEvent(event({}), { text: 'mine', own: 'entry' });
		seed({ 'text/plain': 'mine' });
		expect((await readClipboard())!.own).toBe('entry');
	});
});
