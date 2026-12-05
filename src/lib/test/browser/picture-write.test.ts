// @vitest-environment jsdom
// A copy of one picture: the event's own write first, then the picture write, which a newer write
// stops, and the mark that tells the editor's paste its own copy from a picture of anyone's.
// Missed at first: the guard rows raced only a copy event, and the stub stored a picture the moment
// its parts resolved, where Chromium spends hundreds of ms more on a big one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	copyBlockToClipboard,
	isEditorCopy,
	ownEntryFor,
	readPasteEvent,
	writeClipboardEvent,
	writeClipboardPayload,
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
/** Holds a write whose parts resolved, as the browser still holds it while it stores the PNG. */
let storing: Promise<void> | null;
/** Settles once the last write's parts resolved. */
let partsResolved: Promise<unknown>;

beforeEach(() => {
	landed = [];
	storing = null;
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
					const parts = await (partsResolved = Promise.all(
						Object.entries(item.parts).map(async ([type, part]) => [
							type,
							await (await part).text()
						])
					));
					await storing;
					landed.push(Object.fromEntries(parts));
				})()),
			writeText: async (text: string) => void landed.push({ 'text/plain': text })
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

	const newerWrites: [string, () => unknown][] = [
		['a copy event', () => writeClipboardEvent(event(), { text: 'second' })],
		['a menu copy', () => writeClipboardPayload({ text: 'second' })],
		['a block copy', () => copyBlockToClipboard({ text: 'second' })],
		['"Copy image"', () => writeClipboardPicture(picture(Promise.resolve(new Blob(['PNG2']))))]
	];

	it.each(newerWrites)('never lands over %s begun while its PNG encoded', async (_, newer) => {
		let encoded: (png: Blob) => void = () => {};
		const slow = new Promise<Blob>((resolve) => (encoded = resolve));
		writeClipboardEvent(event(), { text: 'first', picture: () => picture(slow) });
		const first = writing;
		newer();
		encoded(new Blob(['PNG']));
		await expect(first).rejects.toThrow('a newer copy');
		expect(landed.some((item) => item['image/png'] === 'PNG')).toBe(false);
	});

	it('never lands over a write begun after its PNG, while its <img> encoded', async () => {
		let drawn: (tag: string) => void = () => {};
		const html = new Promise<string>((resolve) => (drawn = resolve));
		const png = Promise.resolve(new Blob(['PNG']));
		writeClipboardEvent(event(), { text: 'first', picture: () => ({ png, html }) });
		await png;
		writeClipboardEvent(event(), { text: 'second' });
		drawn('<img src="data:image/png;base64,AA" alt="a">');
		await expect(writing).rejects.toThrow('a newer copy');
		expect(landed).toEqual([]);
	});

	const olderPictures: [string, () => unknown][] = [
		[
			'a copy',
			() =>
				writeClipboardEvent(event(), {
					text: 'first',
					picture: () => picture(Promise.resolve(new Blob(['PNG'])))
				})
		],
		['"Copy image"', () => writeClipboardPicture(picture(Promise.resolve(new Blob(['PNG']))))]
	];

	it.each(olderPictures)(
		'puts a newer copy back where %s, already being stored, landed over it',
		async (_, older) => {
			let stored = () => {};
			storing = new Promise((resolve) => (stored = resolve));
			older();
			const first = writing;
			await partsResolved;
			storing = null;
			const e = event();
			writeClipboardEvent(e, { text: 'second', html: '<table></table>', own: 'entry' });
			stored();
			await first;
			await vi.waitFor(() => expect(landed).toHaveLength(2));
			expect(landed[1]).toEqual({
				'text/plain': 'second',
				'text/html': e.clipboardData!.getData('text/html')
			});
			expect(ownEntryFor('second')).toBe('entry');
		}
	);

	it('puts back only a write begun after the picture, never its own Markdown', async () => {
		let stored = () => {};
		storing = new Promise((resolve) => (stored = resolve));
		writeClipboardEvent(event(), {
			text: 'first',
			picture: () => picture(Promise.resolve(new Blob(['PNG'])))
		});
		const first = writing;
		await partsResolved;
		let storedNewer = () => {};
		storing = new Promise((resolve) => (storedNewer = resolve));
		const newer = writeClipboardPicture(picture(Promise.resolve(new Blob(['PNG2']))));
		stored();
		await first;
		storedNewer();
		await newer;
		expect(landed.filter((item) => !item['image/png'])).toEqual([]);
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
