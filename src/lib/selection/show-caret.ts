/**
 * Scrolls a caret the editor wrote into view, as the browser does for a caret its own key moved:
 * every box around the block that scrolls sideways (a long code line, a wide table), then the page.
 */

import { caretRectAt, neighbourCaretRect } from '../browser/visual-lines';
import { readNativeSelection } from '../browser/selection-read';
import type { ScrollOwner } from '../windowing/scroll-owner';

/** Shows the live selection's focus in `el`; a focus outside `el` is left alone. */
export function showCaret(el: HTMLElement, scroll: Pick<ScrollOwner, 'showPosition'>): void {
	const focus = readNativeSelection()?.focus;
	if (!focus || !el.contains(focus.node)) return;
	scroll.showPosition(() => ({
		el,
		rect() {
			const rect =
				caretRectAt(el, focus.node, focus.offset) ??
				neighbourCaretRect({ startContainer: focus.node, startOffset: focus.offset });
			return rect && new DOMRect(rect.left, rect.top, 1, rect.bottom - rect.top);
		}
	}));
}
