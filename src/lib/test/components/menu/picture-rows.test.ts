import { describe, it, expect, afterEach, vi } from 'vitest';
import {
	copyablePicture,
	pictureCopyRows,
	type CopyablePicture
} from '#lib/components/menu/picture-rows.js';

// A picture menu offers "Copy image" only where it can deliver; the write itself needs a real
// canvas and clipboard, which the clipboard e2e covers.

const PICTURE: CopyablePicture = {
	fields: { alt: 'a', url: '/a.png' },
	pixels: { image: {} as CanvasImageSource, width: 10, height: 10 }
};

describe("a picture's copy rows", () => {
	it('offer Copy image, then Copy as Markdown, for a picture the menu can copy', () => {
		const rows = pictureCopyRows(PICTURE, async () => {});
		expect(rows.map((row) => row.label)).toEqual(['Copy image', 'Copy as Markdown']);
	});

	it('offer Copy as Markdown alone where no picture can be copied', async () => {
		const copied: string[] = [];
		const rows = pictureCopyRows(null, async () => copied.push('markdown'));
		expect(rows.map((row) => row.label)).toEqual(['Copy as Markdown']);
		await rows[0].run();
		expect(copied).toEqual(['markdown']);
	});
});

describe('a picture the menu can copy', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('is none where the clipboard takes no PNG, whatever the image', () => {
		const img = {} as HTMLImageElement;
		vi.stubGlobal('ClipboardItem', undefined);
		expect(copyablePicture(PICTURE.fields, img)).toBeNull();
		vi.stubGlobal(
			'ClipboardItem',
			Object.assign(function () {}, { supports: () => false })
		);
		expect(copyablePicture(PICTURE.fields, img)).toBeNull();
	});

	it('is none for an image that has not loaded', () => {
		vi.stubGlobal(
			'ClipboardItem',
			Object.assign(function () {}, { supports: () => true })
		);
		const loading = { complete: false, naturalWidth: 0 } as HTMLImageElement;
		expect(copyablePicture(PICTURE.fields, loading)).toBeNull();
		expect(copyablePicture(PICTURE.fields, null)).toBeNull();
	});
});
