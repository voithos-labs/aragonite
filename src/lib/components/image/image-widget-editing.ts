/**
 * What a key does while an image widget is selected: Shift+Arrow resizes it. Registered as
 * the image kind's `onSelectedKey` at mount (built-in-blocks.ts), so the shared
 * selected-widget keydown path stays the same for every kind.
 */

import type { InlineWidgetEditingContext } from '../../core/inline/inline-widgets';
import { buildImageEditBytes, resizedImageFields } from '../../core/inline/image-source-bytes';
import { keyboardResizeWidth, MIN_WIDTH } from './image-resize';
import { shownImageEl } from './widget-dom';
import { caretEdgeKey } from '../../schema/keybindings';

const KEYBOARD_STEP = 20;

export function imageWidgetOnSelectedKey(
	e: KeyboardEvent,
	ctx: InlineWidgetEditingContext
): boolean {
	// A resize is an edit; refusing here lets the caller swallow the key and do nothing.
	if (ctx.presentationMode === 'reading') return false;
	// Cmd+Shift+Arrow extends to a line's edge on macOS, so it is no resize there.
	if (!(e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) || caretEdgeKey(e)) {
		return false;
	}
	e.preventDefault();

	// The step starts from the width on screen, as a drag does; a picture with no layout has none.
	const shown = ctx.widgetEl && shownImageEl(ctx.widgetEl);
	const width = shown?.getBoundingClientRect().width ?? 0;
	if (width < MIN_WIDTH) return true;
	const { inline, node } = ctx;
	const delta = e.key === 'ArrowRight' ? KEYBOARD_STEP : -KEYBOARD_STEP;
	const newWidth = keyboardResizeWidth(width, delta, ctx.editorContentWidth);
	const newBytes = buildImageEditBytes(inline, node.raw, resizedImageFields(inline, newWidth));
	// The inline syntax handler that owns these bytes cannot express the resize, but take
	// the key anyway: passing a Shift+Arrow on would extend the selection out of the image.
	if (newBytes === null) return true;
	const newRaw = node.raw.slice(0, ctx.widgetStart) + newBytes + node.raw.slice(ctx.widgetEnd);
	ctx.updateContent(newRaw, ctx.preSelectOffset, ctx.widgetStart + newBytes.length);
	return true;
}
