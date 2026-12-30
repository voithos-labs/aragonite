// How tall a carousel's frame stands: its tallest picture's height as drawn, never past 3:2 of the
// frame's width, which `CarouselBlock.svelte` holds by `aspect-ratio` under the cap written here.

import { isBlankText } from '@voithos-labs/aragonite/plugin/grammar';
import type { Block } from '@voithos-labs/aragonite/plugin';
import { isPicture } from './strip';

interface Size {
	width: number;
	height: number;
}

/** What a slide asks of the frame: its picture's size, all of the 3:2, or nothing. A picture of no
 *  known size yet is `loading`. */
export type Claim = Size | 'whole' | 'nothing' | 'loading';

/** The cap that leaves the frame at 3:2. */
export const UNCAPPED = 'none';

// The column of tools beside a selected picture stays in the frame, unless the picture is under
// 28 px tall.
const LEAST_PX = 144;

/** The CSS `max-height` of every slide, given each one's claim. While a picture loads, the frame
 *  keeps the cap it `held`. */
export function frameCap(claims: readonly Claim[], held: string): string {
	if (claims.includes('whole')) return UNCAPPED;
	if (claims.includes('loading')) return held;
	const heights = claims
		.filter((claim) => typeof claim === 'object')
		.map(({ width, height }) => `min(${height}px, ${(100 * height) / width}cqw)`);
	if (!heights.length) return UNCAPPED;
	return `max(${[`${LEAST_PX}px`, ...new Set(heights)].join(', ')})`;
}

/** What `slide` asks, drawn as `el`. Text needs the frame's whole height, and so do several
 *  pictures, which may wrap onto lines of their own. */
export function claimOf(slide: Block, el: Element): Claim {
	if (isBlankText(slide.text)) return 'nothing';
	if (!isPicture(slide)) return 'whole';
	const [picture, another] = el.querySelectorAll<HTMLElement>('.md-image-widget');
	if (another) return 'whole';
	return picture ? drawnSize(picture) : 'loading';
}

/** The size of every picture this page has loaded, by address, so one drawn again has its size
 *  before its bytes. */
const seen = new Map<string, Size>();

/** Keeps the size of `img`, at its `load`: a browser knows it a little earlier, even while it's
 *  still reporting sizes, when the frame mustn't move. */
export function noteLoaded(img: HTMLImageElement): void {
	const { naturalWidth: width, naturalHeight: height } = img;
	if (width) seen.set(img.getAttribute('src')!, { width, height });
}

/** The size a picture draws at with all the room it wants: a resize drag's, else the one written on
 *  it, else its own. */
function drawnSize(picture: HTMLElement): Claim {
	if (picture.matches('.md-image-broken, .md-image-blocked, .md-image-placeholder'))
		return 'nothing';
	const img = picture.querySelector('img')!;
	const own = seen.get(img.getAttribute('src')!);
	// A cropped picture is as large as the box that crops it.
	const { style } = picture.matches('.md-image-cropped') ? picture : img;
	const [across, down] = style.aspectRatio.split('/').map(Number);
	const ratio = down ? down / across : own && own.height / own.width;
	const width = parseFloat(style.width) || Number(img.getAttribute('width')) || own?.width;
	const height = parseFloat(style.height) || (width && ratio && width * ratio);
	return width && height ? { width, height } : 'loading';
}
