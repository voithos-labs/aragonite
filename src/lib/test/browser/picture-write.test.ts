// @vitest-environment jsdom
// A copy of one picture: the event's own write first, then the picture write, which a newer write
// stops, and the mark that tells the editor's paste its own copy from a picture of anyone's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	isEditorCopy,
	readPasteEvent,
	writeClipboardEvent,
	writeClipboardPicture,
	type PictureParts
} from '#lib/browser/clipboard.js';
import { StubDataTransfer } from '#lib/test/harness/clipboard-events.js';

const event = (payload: Record<string, string> = {}) =>
	({ clipboardData: new StubDataTransfer(payload) }) as unknown as ClipboardEvent;

/** Every item the page wrote, its parts as they resolved; a part that failed fails the write. */
let landed: Record<string, string>[];
/** The last write the page began, settled or not. */
let writing: Promise<unknown>;

beforeEach(() => {
	landed = [];
	vi.stubGlobal(
		'ClipboardItem',
		Object.assign(
			class {
				constructor(readonly parts: Record<string, Promise<Blob> | Blob>) {}
			},
			{ supports: () => true }
		)
	);
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value: {
			write: ([item]: { parts: Record<string, Promise<Blob> | Blob> }[]) =>
				(writing = (async () => {
					const parts = await Promise.all(
						Object.entries(item.parts).map(async ([type, part]) => [
							type,
							await (await part).text()
						])
					);
					landed.push(Object.fromEntries(parts));
				})()),
			writeText: async () => {}
		}
	});
});

afterEach(() => vi.unstubAllGlobals());

const picture = (png: Promise<Blob>): PictureParts => ({
	png,
	html: Promise.resolve('<img src="data:image/png;base64,AA" alt="a">')
});

describe('a copy of one picture', () => {
	it('writes the event’s own set, then the PNG, its text and its marked <img>', async () => {
		const e = event();
		const png = new Blob(['PNG'], { type: 'image/png' });
		writeClipboardEvent(e, {
			text: '![a](x.png)',
			own: 'entry',
			picture: () => picture(Promise.resolve(png))
		});
		expect(e.clipboardData!.getData('text/plain')).toBe('![a](x.png)');
		await vi.waitFor(() => expect(landed).toHaveLength(1));
		expect(landed[0]['image/png']).toBe('PNG');
		expect(landed[0]['text/plain']).toBe('![a](x.png)');
		expect(landed[0]['text/html']).toContain('<img data-aragonite-copy="" src="data:image/png');
	});

	it('never lands over a write begun while its PNG encoded', async () => {
		let encoded: (png: Blob) => void = () => {};
		const slow = new Promise<Blob>((resolve) => (encoded = resolve));
		writeClipboardEvent(event(), { text: 'first', picture: () => picture(slow) });
		writeClipboardEvent(event(), { text: 'second' });
		encoded(new Blob(['PNG']));
		await expect(writing).rejects.toThrow('a newer copy');
		expect(landed).toEqual([]);
	});

	it('leaves "Copy image" unmarked, so a paste of it imports the picture', async () => {
		await writeClipboardPicture(picture(Promise.resolve(new Blob(['PNG']))));
		expect(landed[0]['text/html']).not.toContain('data-aragonite-copy');
		expect(landed[0]['text/plain']).toBeUndefined();
	});
});

describe('the editor’s own copy, at a paste', () => {
	it('is a clipboard holding the own entry, or the mark on its picture copy', () => {
		const marked = '<html><body><img data-aragonite-copy="" src="data:,"></body></html>';
		expect(isEditorCopy(readPasteEvent(event({ 'text/html': marked, 'text/plain': 'x' })))).toBe(
			true
		);
		expect(isEditorCopy(readPasteEvent(event({ 'application/x-aragonite-range': 'e' })))).toBe(
			true
		);
	});

	it('is not one whose HTML only names the editor as its generator', () => {
		const copyImage = '<meta name="generator" content="aragonite"><img src="data:,">';
		expect(isEditorCopy(readPasteEvent(event({ 'text/html': copyImage })))).toBe(false);
		expect(isEditorCopy(readPasteEvent(event({ 'text/plain': 'never written here' })))).toBe(false);
	});
});
