import { describe, it, expect } from 'vitest';
import { parseInline } from '#lib/core/inline/index.js';
import {
	pictureCopyOf,
	pictureUrlHtml,
	type PictureFields
} from '../../components/image/picture-copy';

// What a copy event writes beside a picture's Markdown. The PNG write after it needs a real canvas
// and clipboard, which the clipboard e2e covers.

const WEB: PictureFields = { alt: 'circle', url: 'https://example.com/a.png' };

describe("a copy event's picture HTML", () => {
	it('carries an absolute http(s) URL as written, with the alt text, title and size, escaped', () => {
		const html = pictureUrlHtml({
			alt: 'a "b" <c> & d',
			url: WEB.url,
			title: 't',
			width: 300,
			height: 200
		});
		expect(html).toBe(
			'<img src="https://example.com/a.png" alt="a &quot;b&quot; &lt;c&gt; &amp; d" title="t" width="300" height="200">'
		);
	});

	it('keeps an empty alt and leaves out a size the document leaves out', () => {
		expect(pictureUrlHtml({ alt: '', url: WEB.url })).toBe(
			'<img src="https://example.com/a.png" alt="">'
		);
	});

	it('is none for a relative, data: or host-only URL, and for a cropped picture', () => {
		for (const url of [
			'/demo/a.png',
			'assets/a.png',
			'data:image/png;base64,AA',
			'asset://x/a.png'
		])
			expect(pictureUrlHtml({ ...WEB, url }), url).toBeNull();
		const cropped = { ...WEB, width: 100, height: 100, crop: { x: 50, y: 50, z: 1 } };
		expect(pictureUrlHtml(cropped)).toBeNull();
	});
});

describe('what a copy of one picture adds to its Markdown', () => {
	const image = (raw: string) => parseInline(raw, 0, raw.length).find((n) => n.kind === 'image')!;

	it('adds no picture where no pixels can be read, only the URL the document writes', () => {
		expect(pictureCopyOf(image('![a](https://example.com/a.png)'), null)).toEqual({
			html: '<img src="https://example.com/a.png" alt="a">'
		});
		expect(pictureCopyOf(image('![a](/a.png)'), null)).toEqual({});
	});
});
