/**
 * An image copied as a picture, for the apps that paste pictures: the PNG and `<img>` a copy of one
 * picture adds beside its Markdown, and what the menu's "Copy image" writes. Its pixels come from one
 * place, `readablePixels`, which today reads the `<img>` the editor drew, only where the page may.
 *
 * The PNG is encoded after the copy event, full size, by the write that follows it. The event itself
 * never encodes: its `<img>` carries the image's own URL where the document writes an absolute
 * `http(s)` one, and is left out otherwise.
 */

import type { ImageFields, InlineNode } from '../../core/nodes';
import type { ClipboardWrite, PictureParts } from '../../browser/clipboard';
import { cropSourceRect } from './image-crop';

/** The image as the document writes it: never the URL a host resolved it to. */
export type PictureFields = Pick<
	ImageFields,
	'alt' | 'url' | 'title' | 'width' | 'height' | 'crop'
>;

/** The fields of an image node as the editor's parse reads them. */
export const pictureFieldsOf = (image: InlineNode): PictureFields => ({
	alt: image.alt ?? '',
	url: image.url ?? '',
	title: image.title,
	width: image.width,
	height: image.height,
	crop: image.crop
});

/** Pixels the page may read, at their own size. */
export interface PicturePixels {
	image: CanvasImageSource;
	width: number;
	height: number;
}

interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** What a copy of the picture `img` draws adds to its Markdown: the `<img>` the event writes, and
 *  the picture the write after it encodes where the page may read the pixels. */
export function pictureCopyOf(
	image: InlineNode,
	img: HTMLImageElement | null
): Pick<ClipboardWrite, 'html' | 'picture'> {
	const fields = pictureFieldsOf(image);
	const pixels = readablePixels(img);
	const html = pictureUrlHtml(fields);
	return {
		...(html && { html }),
		...(pixels && { picture: () => pictureFile(fields, pixels) })
	};
}

/** The `<img>` a copy event writes: the image's own absolute `http(s)` URL; null for any other, and
 *  for a cropped picture, which the URL would show whole. */
export function pictureUrlHtml(fields: PictureFields): string | null {
	return !fields.crop && /^https?:\/\//i.test(fields.url) ? imgTag(fields, fields.url) : null;
}

/** The picture as shown, full size, as a PNG, and the `<img>` HTML showing it. */
export function pictureFile(fields: PictureFields, pixels: PicturePixels): PictureParts {
	const png = new Promise<Blob>((resolve, reject) => {
		const canvas = drawn(pixels, shownRect(fields, pixels));
		if (!canvas) return reject(new Error('the picture could not be drawn'));
		canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no PNG'))), 'image/png');
	});
	return { png, html: png.then(dataUrl).then((src) => imgTag(fields, src)) };
}

/** `img`'s pixels where the page may read them: loaded, and not from another origin that
 *  withholds them (drawing those taints a canvas, so a one-pixel read finds out). */
export function readablePixels(img: HTMLImageElement | null): PicturePixels | null {
	if (!img?.complete || img.naturalWidth === 0) return null;
	const probe = canvasOf(1, 1)?.getContext('2d');
	try {
		probe?.drawImage(img, 0, 0, 1, 1);
		probe?.getImageData(0, 0, 1, 1);
	} catch {
		return null;
	}
	return probe ? { image: img, width: img.naturalWidth, height: img.naturalHeight } : null;
}

/** The part of the pixels the picture shows: a crop's window, else all of them. */
function shownRect(fields: PictureFields, pixels: PicturePixels): Rect {
	const natural = { width: pixels.width, height: pixels.height };
	if (!fields.crop || fields.width === undefined || fields.height === undefined)
		return { x: 0, y: 0, ...natural };
	return cropSourceRect({ width: fields.width, height: fields.height }, natural, fields.crop);
}

function drawn(pixels: PicturePixels, rect: Rect): HTMLCanvasElement | null {
	const canvas = canvasOf(Math.round(rect.width), Math.round(rect.height));
	const g = canvas?.getContext('2d');
	if (!canvas || !g) return null;
	g.drawImage(
		pixels.image,
		rect.x,
		rect.y,
		rect.width,
		rect.height,
		0,
		0,
		canvas.width,
		canvas.height
	);
	return canvas;
}

function canvasOf(width: number, height: number): HTMLCanvasElement | null {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	return canvas.getContext('2d') ? canvas : null;
}

function imgTag(fields: PictureFields, src: string): string {
	const attrs: [string, string | number | undefined][] = [
		['src', src],
		['alt', fields.alt],
		['title', fields.title || undefined],
		['width', fields.width],
		['height', fields.height]
	];
	const written = attrs.filter(([, value]) => value !== undefined);
	return `<img ${written.map(([name, value]) => `${name}="${escapeAttr(String(value))}"`).join(' ')}>`;
}

const escapeAttr = (value: string): string =>
	value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function dataUrl(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}
