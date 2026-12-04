import { describe, it, expect } from 'vitest';
import {
	SYNC_PIXEL_CAP,
	pictureHtml,
	syncPictureSource,
	type PictureFields,
	type PicturePixels
} from '../../components/image/picture-copy';

// What a copy event's picture HTML takes its `src` from; drawing the pixels needs a real canvas,
// which the clipboard e2e covers.

const pixels = (width: number, height: number): PicturePixels => ({
	image: {} as CanvasImageSource,
	width,
	height
});

const IMAGE: PictureFields = { alt: 'circle', url: '/demo/transmutation.png' };
const WEB: PictureFields = { alt: 'circle', url: 'https://example.com/a.png' };

describe('where a copy event takes the picture from', () => {
	it('draws readable pixels up to the cap', () => {
		const side = Math.floor(Math.sqrt(SYNC_PIXEL_CAP));
		expect(syncPictureSource(IMAGE, pixels(side, side))).toEqual({
			draw: { x: 0, y: 0, width: side, height: side }
		});
	});

	it('writes no picture for readable pixels past the cap with a relative URL', () => {
		expect(syncPictureSource(IMAGE, pixels(SYNC_PIXEL_CAP + 1, 1))).toBeNull();
	});

	it('writes an absolute http(s) URL as written, past the cap or with no pixels', () => {
		expect(syncPictureSource(WEB, pixels(SYNC_PIXEL_CAP + 1, 1))).toEqual({ url: WEB.url });
		expect(syncPictureSource(WEB, null)).toEqual({ url: WEB.url });
	});

	it('never writes a relative or host-resolved URL', () => {
		expect(syncPictureSource(IMAGE, null)).toBeNull();
		expect(syncPictureSource({ ...IMAGE, url: 'assets/a.png' }, null)).toBeNull();
	});

	it('reuses a data: URL as written, with no pixels and past the cap', () => {
		const url = 'data:image/png;base64,iVBORw0K';
		expect(syncPictureSource({ ...IMAGE, url }, null)).toEqual({ url });
		expect(syncPictureSource({ ...IMAGE, url }, pixels(SYNC_PIXEL_CAP + 1, 1))).toEqual({ url });
	});

	it("draws a cropped picture's window, and counts the window against the cap", () => {
		const cropped = { ...WEB, width: 100, height: 100, crop: { x: 0, y: 0, z: 2 } };
		// Square frame over a 4000x2000 image: cover fit shows 2000x2000, halved by the zoom.
		expect(syncPictureSource(cropped, pixels(4000, 2000))).toEqual({
			draw: { x: 0, y: 0, width: 1000, height: 1000 }
		});
	});

	it('writes no URL for a cropped picture, which the URL would show whole', () => {
		const cropped = { ...WEB, width: 100, height: 100, crop: { x: 50, y: 50, z: 1 } };
		expect(syncPictureSource(cropped, null)).toBeNull();
		expect(syncPictureSource({ ...cropped, url: 'data:image/png;base64,AA' }, null)).toBeNull();
	});
});

describe("a copy event's picture HTML", () => {
	it('carries the alt text, title and the size the document gives, escaped', () => {
		const html = pictureHtml(
			{ alt: 'a "b" <c> & d', url: WEB.url, title: 't', width: 300, height: 200 },
			null
		);
		expect(html).toBe(
			'<img src="https://example.com/a.png" alt="a &quot;b&quot; &lt;c&gt; &amp; d" title="t" width="300" height="200">'
		);
	});

	it('keeps an empty alt and leaves out a size the document leaves out', () => {
		expect(pictureHtml({ alt: '', url: WEB.url }, null)).toBe(
			'<img src="https://example.com/a.png" alt="">'
		);
	});

	it('is null where no picture goes', () => {
		expect(pictureHtml(IMAGE, null)).toBeNull();
	});
});
