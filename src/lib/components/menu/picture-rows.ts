/**
 * The copy rows of a menu whose subject is a picture: "Copy image", the picture for the apps that
 * paste pictures, and "Copy as Markdown", its text. "Copy image" shows only where it can deliver:
 * one picture, pixels the page may read, and a clipboard that takes a PNG.
 */

import { COPY_AS_MARKDOWN, COPY_IMAGE } from '../../a11y-strings';
import { clipboardTakesPictures, writeClipboardPicture } from '../../browser/clipboard';
import {
	pictureFile,
	readablePixels,
	type PictureFields,
	type PicturePixels
} from '../image/picture-copy';
import type { Icon } from '../../menu-icons';

/** A copy row, run inside its press's click. */
export interface PictureRow {
	id: string;
	label: string;
	icon: Icon;
	run(): Promise<unknown>;
}

/** One picture whose pixels the page may read. */
export interface CopyablePicture {
	fields: PictureFields;
	pixels: PicturePixels;
}

/** "Copy image" where `picture` is one the menu can copy, then "Copy as Markdown". */
export function pictureCopyRows(
	picture: CopyablePicture | null,
	copyMarkdown: () => Promise<unknown>
): PictureRow[] {
	const markdown: PictureRow = {
		id: 'picture.copy-markdown',
		label: COPY_AS_MARKDOWN,
		icon: 'type',
		run: copyMarkdown
	};
	if (!picture) return [markdown];
	const { fields, pixels } = picture;
	const image: PictureRow = {
		id: 'picture.copy',
		label: COPY_IMAGE,
		icon: 'copy',
		run: () => writeClipboardPicture(pictureFile(fields, pixels))
	};
	return [image, markdown];
}

/** The picture `img` draws, where the menu can copy it; read when the menu opens. */
export function copyablePicture(
	fields: PictureFields,
	img: HTMLImageElement | null
): CopyablePicture | null {
	const pixels = clipboardTakesPictures() ? readablePixels(img) : null;
	return pixels && { fields, pixels };
}
