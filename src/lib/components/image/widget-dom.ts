// The widget reports its raw bytes through data-source-start and data-source-end, which
// `browser/offsets.ts` reads; its textContent stays empty so a prose block's
// `textContent === marker prefix + raw` still holds.

import type { InlineNode } from '../../core/nodes';
import type { ImageLoadPolicy } from '../../core/inline-render';
import type { ImageCrossOrigin } from '../../host-hooks';
import { isAllowedImageSrcScheme } from '../../core/url-policy';
import { findSurfacePathForElement } from '../../selection/path-lookup';
import { devWarn } from '@voithos-labs/aragonite/dev-checks';
import { applyCropToWidget } from './image-crop';
import { widgetSourceRange } from '../../core/inline/widget-shell';

export interface BuildImageWidgetOpts {
	resolveImageUrl: (rawUrl: string) => string;
	imageCrossOrigin?: ImageCrossOrigin;
	imageLoadPolicy?: ImageLoadPolicy;
	/** URLs that failed to load this session, so a rebuilt <img> renders broken at once instead
	 *  of flickering until its `error` fires again. */
	brokenUrlCache: Set<string>;
}

export function buildImageWidget(
	node: InlineNode,
	_raw: string,
	opts: BuildImageWidgetOpts
): HTMLSpanElement {
	const widget = document.createElement('span');
	widget.className = 'md-image-widget';
	// `data-inline-widget` marks any widget the caret cannot enter, and is read by the
	// caret code, the selection painter and the raw reader; `data-image-widget` is this one.
	widget.dataset.inlineWidget = '';
	widget.dataset.imageWidget = '';
	widget.dataset.sourceStart = String(node.start);
	widget.dataset.sourceEnd = String(node.end);
	widget.setAttribute('contenteditable', 'false');

	// On `click`, not `pointerdown`, so a drag can still start on the image; a Shift-click
	// extends the block's own selection.
	widget.addEventListener('click', (e) => {
		if (e.shiftKey) return;
		// Resolved at the click: content inserted above moves the block's path without a
		// rebuild of this widget, so a path stored at build time would go stale.
		const paragraphPath = findSurfacePathForElement(widget);
		if (!paragraphPath) return;
		// Match TextEditableBlock.snapClickToWidgetEdge, which puts the caret at the
		// widget's right edge, so Ctrl+Z restores the caret where the click left it.
		const event = new CustomEvent('image-widget-select', {
			bubbles: true,
			detail: {
				paragraphPath,
				sourceStart: node.start,
				preSelectOffset: node.end
			}
		});
		widget.dispatchEvent(event);
	});

	const img = document.createElement('img');
	// A default-draggable <img> starts a native HTML5 drag that swallows the
	// pointermove stream a cross-block drag needs.
	img.draggable = false;
	img.alt = node.alt ?? '';
	const resolvedUrl = safeResolve(opts.resolveImageUrl, node.url ?? '');
	const policy = opts.imageLoadPolicy ?? 'auto';
	if (!isAllowedImageSrcScheme(resolvedUrl)) {
		widget.classList.add('md-image-blocked');
	} else if (policy === 'placeholder') {
		widget.classList.add('md-image-placeholder');
	} else {
		// Set before `src`, so the one request the image makes is already in that mode.
		const crossOrigin = safeCrossOrigin(opts.imageCrossOrigin, resolvedUrl);
		if (crossOrigin) img.crossOrigin = crossOrigin;
		img.src = resolvedUrl;
	}
	if (node.title) img.title = node.title;
	if (node.width !== undefined) img.setAttribute('width', String(node.width));
	if (node.height !== undefined) img.setAttribute('height', String(node.height));
	// A `|WxH` box reserves space before the bytes arrive and survives the decode, where the
	// attributes alone lose to the natural ratio; with a crop it is the frame.
	if (node.width !== undefined && node.height !== undefined) {
		img.style.aspectRatio = `${node.width} / ${node.height}`;
		if (node.crop) {
			applyCropToWidget(widget, img, { width: node.width, height: node.height }, node.crop);
		}
	}
	const markBroken = (): void => {
		opts.brokenUrlCache.add(resolvedUrl);
		widget.classList.add('md-image-broken');
	};
	// Broken means the request finished and produced nothing to lay out, so each place
	// below checks that it finished: `complete` here, and the load event itself below.
	const hasNoIntrinsicSize = (): boolean => img.naturalWidth === 0;
	// Only a loaded image can be broken: a blocked or placeholder widget leaves src unset,
	// and an unset <img> reports complete with naturalWidth 0 in a real browser.
	if (img.src && (opts.brokenUrlCache.has(resolvedUrl) || (img.complete && hasNoIntrinsicSize()))) {
		markBroken();
	}
	img.addEventListener('error', markBroken);
	// `load` can fire with no size (a truncated body, an SVG without dimensions), so it is
	// checked here rather than a render later.
	img.addEventListener('load', () => {
		if (hasNoIntrinsicSize()) {
			markBroken();
			return;
		}
		opts.brokenUrlCache.delete(resolvedUrl);
		widget.classList.remove('md-image-broken');
	});
	widget.appendChild(img);

	return widget;
}

/** The `<img>` of the picture whose source starts at `sourceStart` in `block`; null where none does. */
export function pictureIn(
	block: Element | undefined,
	sourceStart: number
): HTMLImageElement | null {
	const widgets = block?.querySelectorAll('[data-image-widget]') ?? [];
	const widget = Array.from(widgets).find((w) => widgetSourceRange(w)?.start === sourceStart);
	return widget?.querySelector('img') ?? null;
}

/** The element a picture shows its size by: the frame of a cropped picture, else its `<img>`. */
export function shownImageEl(widget: HTMLElement): HTMLElement | null {
	return widget.classList.contains('md-image-cropped') ? widget : widget.querySelector('img');
}

function safeCrossOrigin(
	hook: ImageCrossOrigin | undefined,
	url: string
): ReturnType<ImageCrossOrigin> {
	try {
		return hook?.(url) ?? null;
	} catch (e) {
		devWarn('image-widget', 'imageCrossOrigin threw', e);
		return null;
	}
}

function safeResolve(resolver: (u: string) => string, url: string): string {
	try {
		const out = resolver(url);
		if (typeof out !== 'string') {
			devWarn('image-widget', 'resolveImageUrl returned non-string; falling back to raw URL');
			return url;
		}
		return out;
	} catch (e) {
		devWarn('image-widget', 'resolveImageUrl threw', e);
		return url;
	}
}
