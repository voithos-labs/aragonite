// What the image overlay writes and reads: the popover's field edits, a resize, a removal, and
// dropping a selected widget whose bytes are gone. Every write goes through the inline range write.

import type { Document, ImageFields, InlineNode } from '../../core/nodes';
import type { NodeView } from '../../core/node-views';
import type { InlineRangeCommit } from '../../editor-actions/inline-range-commit';
import { FALLBACK_CONTENT_WIDTH } from '../../windowing/typography-estimates';
import { laysSideways } from '../../schema/block-kind-descriptor';
import { blockNodeAt } from '../../tree-operations/node-primitives';
import {
	buildImageEditBytes,
	imageFieldsFromInline,
	resizedImageFields,
	sameImageFields
} from '../../core/inline/image-source-bytes';
import { selectWidgetWhole } from '../../selection/place-caret';
import { widgetMovedTo, widgetOpener, type WidgetTarget } from '../../selection/primitives';
import type { BlockSpan, HeldPlace } from '../../selection/range-bytes';
import type { SelectionState } from '../../selection/selection-state.svelte';
import type { CaretWriter } from '../../browser/caret-writer';
import { blockContentElAt, widgetElAt } from '../../caret/block-el-lookup';
import type { Reading } from '../../schema/reading';
import { widgetNodeIn, widgetSpanAt } from '../blocks/text/widget-adjacency';
import { observeResizeNow } from '../../windowing/observe-resize';
import type { LayoutTrack } from '../overlays/layout-track';

// ── Public API ──────────────────────────────────────────────────────────

export interface ImageEditCommitterDeps {
	getDoc: () => Document;
	getEditorEl: () => HTMLElement | null;
	selection: SelectionState;
	caretWriter: CaretWriter;
	/** The editor's inline range write, which every popover edit goes through. */
	inlineRange: InlineRangeCommit;
	/** How the editor reads its bytes: the image is found in the block as drawn, and the block's
	 *  own raw-write rule reads its grammar. */
	reading: Reading;
	/** Keeps the overlay on its picture, whatever moves the blocks. */
	track: LayoutTrack['track'];
	holdSpan: (span: BlockSpan) => HeldPlace<BlockSpan> | null;
	/** Writes what the open popover holds unwritten, while its own image is still selected. */
	commitPopover(): void;
}

export interface SelectedImageFields {
	image: InlineNode;
	widgetEl: HTMLElement | null;
}

export interface ImageEditCommitter {
	getSelectedImageFields(): SelectedImageFields | null;
	/** Writes only if the image at `target` still reads as `seenFields`, the image the popover
	 *  last showed, so a draft never lands on another image. */
	commitImageEdit(target: WidgetTarget, seenFields: ImageFields, newFields: ImageFields): void;
	/** The bytes `commitImageEdit` would write, or `null` if it would refuse; the popover
	 *  compares against these to see whether anything changed. */
	buildEditBytes(target: WidgetTarget, newFields: ImageFields): string | null;
	commitImageResize(newWidth: number, newHeight: number | undefined): void;
	removeImage(target: WidgetTarget): void;
	dismissImagePopover(): void;
	getEditorContentWidth(): number;
	attachWidgetSelectListener(): () => void;
	/** Ends a selected widget once a write took it, or left no widget at its bytes. */
	clearStaleSelection(): void;
	syncOverlayToWidget(getOverlay: () => HTMLElement | null): () => void;
}

export function createImageEditCommitter(deps: ImageEditCommitterDeps): ImageEditCommitter {
	const { getDoc, getEditorEl, selection, inlineRange } = deps;

	const imageAt = (target: WidgetTarget): InlineNode | null => {
		const paragraph = blockNodeAt(getDoc(), target.paragraphPath);
		return paragraph ? findImageInParagraph(paragraph, target.sourceStart, deps.reading) : null;
	};

	function getSelectedImageFields(): SelectedImageFields | null {
		const sel = selection.widget;
		const image = sel && imageAt(sel);
		if (!sel || !image) return null;
		const root = getEditorEl();
		return { image, widgetEl: root && widgetElAt(root, sel.paragraphPath, sel.sourceStart) };
	}

	function resolveEdit(
		target: WidgetTarget,
		newFields: ImageFields
	): { image: InlineNode; bytes: string } | null {
		const paragraph = blockNodeAt(getDoc(), target.paragraphPath);
		if (!paragraph) return null;
		const image = findImageInParagraph(paragraph, target.sourceStart, deps.reading);
		if (!image) return null;
		const bytes = buildImageEditBytes(image, paragraph.raw, newFields);
		return bytes === null ? null : { image, bytes };
	}

	function buildEditBytes(target: WidgetTarget, newFields: ImageFields): string | null {
		return resolveEdit(target, newFields)?.bytes ?? null;
	}

	function commitImageEdit(
		target: WidgetTarget,
		seenFields: ImageFields,
		newFields: ImageFields
	): void {
		const image = imageAt(target);
		if (!image || !sameImageFields(imageFieldsFromInline(image), seenFields)) return;
		writeImageEdit(target, newFields);
	}

	// The caret from before the image was selected anchors the undo entry when no other caret
	// answers: the popover can commit after the selection has moved on.
	function writeImageEdit(target: WidgetTarget, newFields: ImageFields): void {
		const edit = resolveEdit(target, newFields);
		if (!edit) return;
		void inlineRange.commitInlineRange(
			target.paragraphPath,
			edit.image.start,
			edit.image.end,
			edit.bytes,
			target.preSelectOffset
		);
	}

	function commitImageResize(newWidth: number, newHeight: number | undefined): void {
		const sel = selection.widget;
		if (!sel) return;
		const ctx = getSelectedImageFields();
		if (!ctx) return;
		writeImageEdit(sel, resizedImageFields(ctx.image, newWidth, newHeight));
	}

	/** The whole `![...](...)` span goes and the caret lands where the image was, as a Delete on it
	 *  leaves it. The image stays selected until the write has begun, so undo reads its caret. */
	function removeImage(target: WidgetTarget): void {
		const image = imageAt(target);
		if (!image) return;
		void inlineRange.commitInlineRange(
			target.paragraphPath,
			image.start,
			image.end,
			'',
			image.start,
			{ landCaret: true }
		);
		selection.clearWidget();
	}

	function dismissImagePopover(): void {
		selection.clearWidget();
	}

	function getEditorContentWidth(): number {
		return getEditorEl()?.clientWidth ?? FALLBACK_CONTENT_WIDTH;
	}

	function attachWidgetSelectListener(): () => void {
		const root = getEditorEl();
		if (!root) return () => {};
		const handler = (e: Event) => {
			const target = (e as CustomEvent).detail as WidgetTarget;
			// The popover's write can move the image just pressed, so it's held across it.
			const place = deps.holdSpan(widgetOpener(target));
			deps.commitPopover();
			const now = place?.now();
			place?.release();
			selectWidgetWhole(
				selection,
				deps.caretWriter,
				now ? widgetMovedTo(target, now) : target,
				(path) => blockContentElAt(root, path)
			);
		};
		root.addEventListener('image-widget-select', handler);
		return () => root.removeEventListener('image-widget-select', handler);
	}

	function clearStaleSelection(): void {
		const sel = selection.widget;
		if (!sel || !widgetSpanAt(getDoc(), sel, deps.reading)) selection.clearWidget();
	}

	/** Whether `widgetEl`, in the block at `path`, is in a strip's child (a carousel's slide) that shows
	 *  only in part: on its way in or out. A child wider than its strip never fits, so it counts as in. */
	function slidesPast(widgetEl: HTMLElement, path: readonly number[]): boolean {
		for (let depth = path.length - 1; depth > 0; depth--) {
			const holder = blockNodeAt(getDoc(), path.slice(0, depth));
			if (!holder || !laysSideways(holder)) continue;
			const child = JSON.stringify(path.slice(0, depth + 1));
			const slide = widgetEl.closest(`[data-block-path='${child}']`);
			const frame = slide?.parentElement?.getBoundingClientRect();
			if (!slide || !frame) return false;
			const { left, right, width } = slide.getBoundingClientRect();
			return width <= frame.width + 1 && (left < frame.left - 1 || right > frame.right + 1);
		}
		return false;
	}

	function syncOverlayToWidget(getOverlay: () => HTMLElement | null): () => void {
		const noop = () => {};
		const overlayEl = getOverlay();
		const editorEl = getEditorEl();
		if (!overlayEl || !editorEl) return noop;

		// Each commit rebuilds the inline DOM, so the widget is re-resolved on every update and
		// the observer re-attached when it changes.
		let stopObserving: (() => void) | null = null;
		let observed: HTMLElement | null = null;

		const measure = () => {
			const widgetEl = getSelectedImageFields()?.widgetEl;
			if (!widgetEl) return;
			const away = slidesPast(widgetEl, selection.widget!.paragraphPath);
			if (widgetEl !== observed) {
				stopObserving?.();
				// At once, not a pass later: a resize drag needs the ring on the picture's edge this frame.
				stopObserving = observeResizeNow(widgetEl, () => measure()?.());
				observed = widgetEl;
			}
			const wRect = widgetEl.getBoundingClientRect();
			const eRect = editorEl.getBoundingClientRect();
			const cs = getComputedStyle(editorEl);
			const borderTop = parseFloat(cs.borderTopWidth) || 0;
			const borderLeft = parseFloat(cs.borderLeftWidth) || 0;
			const top = wRect.top - eRect.top - borderTop + editorEl.scrollTop;
			const left = wRect.left - eRect.left - borderLeft + editorEl.scrollLeft;
			return () => {
				// Clipped, not hidden, so an open alt field keeps focus and what's typed in it; and at the
				// view's corner, since past the editor's edge even a clipped one adds a scrollbar.
				overlayEl.style.clipPath = away ? 'inset(50%)' : '';
				overlayEl.style.top = `${away ? editorEl.scrollTop : top}px`;
				overlayEl.style.left = `${away ? editorEl.scrollLeft : left}px`;
				overlayEl.style.width = `${away ? 0 : wRect.width}px`;
				overlayEl.style.height = `${away ? 0 : wRect.height}px`;
			};
		};
		const stopTracking = deps.track(measure);
		return () => {
			stopTracking();
			stopObserving?.();
		};
	}

	return {
		getSelectedImageFields,
		commitImageEdit,
		buildEditBytes,
		commitImageResize,
		removeImage,
		dismissImagePopover,
		getEditorContentWidth,
		attachWidgetSelectListener,
		clearStaleSelection,
		syncOverlayToWidget
	};
}

// ── Internal ────────────────────────────────────────────────────────────

// The overlay and the popover edit images only; any other widget selected whole reads as none.
function findImageInParagraph(
	para: NodeView,
	sourceStart: number,
	reading: Reading
): InlineNode | null {
	const widget = widgetNodeIn(para, sourceStart, reading);
	return widget?.kind === 'image' ? widget : null;
}
