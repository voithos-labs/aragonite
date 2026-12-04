/**
 * An image copied as a picture, for the apps that paste pictures: the `<img>` HTML a copy writes
 * beside the image's Markdown, and the PNG the menu's "Copy image" writes. Its pixels come from one
 * place, `readablePixels`, which today reads the `<img>` the editor drew, only where the page may.
 *
 * A copy event can't wait, so its HTML is encoded on the spot and only up to `SYNC_PIXEL_CAP`;
 * past that, or with no pixels to read, the HTML carries the image's own URL when the document
 * writes an absolute `http(s)` one, and is left out otherwise. "Copy image" runs from a click,
 * which may wait, so it always encodes the picture full size.
 */

import type { ImageFields, InlineNode } from '../../core/nodes';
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

/** Pixels a copy event encodes at most: about 50 ms of PNG encoding on Chromium and Firefox,
 *  the first copy of a picture shown small included. */
export const SYNC_PIXEL_CAP = 1_000_000;

interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Where a copy's `<img>` takes its `src`: the pixels drawn from `rect`, or a URL as written. */
export type PictureSource = { draw: Rect } | { url: string };

/** The `<img>` HTML a copy event writes; null where none goes. */
export function pictureHtml(fields: PictureFields, pixels: PicturePixels | null): string | null {
	const source = syncPictureSource(fields, pixels);
	if (!source) return null;
	if ('url' in source) return imgTag(fields, source.url);
	const canvas = drawn(pixels!, source.draw);
	return canvas && imgTag(fields, canvas.toDataURL('image/png'));
}

/** Where a copy event's `<img>` takes its `src`; null where it writes none. */
export function syncPictureSource(
	fields: PictureFields,
	pixels: PicturePixels | null
): PictureSource | null {
	if (!fields.crop && /^data:image\//i.test(fields.url)) return { url: fields.url };
	const rect = pixels && shownRect(fields, pixels);
	if (rect && rect.width * rect.height <= SYNC_PIXEL_CAP) return { draw: rect };
	// A URL shows the whole image, so a cropped one would paste as something it isn't.
	return !fields.crop && /^https?:\/\//i.test(fields.url) ? { url: fields.url } : null;
}

/** The menu's "Copy image": the picture full size as a PNG, and the `<img>` HTML showing it. */
export function pictureFile(
	fields: PictureFields,
	pixels: PicturePixels
): { png: Promise<Blob>; html: Promise<string> } {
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
