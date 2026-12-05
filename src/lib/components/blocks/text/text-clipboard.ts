/**
 * The clipboard of a block whose text takes inline constructs, a paragraph's or a table cell's: a
 * selected widget, then the block's own range, on the surface's shared steps. The component keeps
 * the oncopy and oncut bindings; a paste arrives at the editor root, which asks `preparePaste`.
 */

import type { NodeView } from '../../../core/node-views';
import type { SurfaceBackend } from '../editable/surface-backend';
import type { SelectionState } from '../../../selection/selection-state.svelte';
import type { EditableSurface } from '../editable/editable-surface';
import type { ClipboardHandlers, RevealFold } from '../editable/surface-clipboard';
import type { ClipboardTake } from '../editable/clipboard-step';
import { replaceDrawnRange } from '../../../tree-operations/leaf-range';
import { replaceSelectedWidget } from './widget-interaction';
import { widgetNodeIn, widgetSpanIn, type WidgetRange } from './widget-adjacency';
import { pictureCopyOf } from '../../image/picture-copy';
import type { RawRange } from '../../../browser/offsets';
import type { Reading } from '../../../schema/reading';
import type { StoredAs } from '../../../schema/stored-as';

export interface TextClipboardDeps {
	get node(): NodeView;
	get index(): number;
	get myPath(): number[];
	/** Local caret reads go through `cursor`; the surface's `caret` is read only for the caret
	 *  undo puts back after a cut. */
	cursor: SurfaceBackend;
	surface: Pick<EditableSurface, 'clipboard' | 'copyRange' | 'caret' | 'blockEdit'>;
	selection: SelectionState;
	setPendingCursor: (offset: number | null) => void;
	/** Close a widget's shown source before a cut or paste, so it lands in the rendered block.
	 *  Null when no source was showing. */
	foldRevealBeforeMutation: () => RevealFold | null;
	/** How this editor reads its bytes: which widgets the block holds, and the join rules a cut
	 *  takes (live-mode.md § 4.5). */
	get reading(): Reading;
	/** Where the block's bytes are stored, read when a cut writes. */
	storedAs: () => StoredAs;
	/** The `<img>` of the picture whose source starts at `sourceStart`; null for any other widget. */
	pictureAt(sourceStart: number): HTMLImageElement | null;
}

interface SelectedWidget {
	inline: WidgetRange;
	/** Where the caret was before the widget was selected. */
	preSelectOffset: number;
}

export interface TextClipboard extends ClipboardHandlers {
	/** The block's handler for a copy or a cut the editor root received: a selected widget clears
	 *  the browser selection, so the event arrives at `<body>`, past the block's own binding. */
	claimRootClipboard(event: ClipboardEvent): void;
}

export function createTextClipboard(deps: TextClipboardDeps): TextClipboard {
	// Null unless a widget on this block is selected and still present in the parsed
	// inline content. Shared by copy, cut, and paste over a widget.
	function selectedWidgetOnThisBlock(): SelectedWidget | null {
		const selected = deps.selection.widgetIn(deps.myPath);
		const inline = selected && widgetSpanIn(deps.node, selected.sourceStart, deps.reading);
		return selected && inline ? { inline, preSelectOffset: selected.preSelectOffset } : null;
	}

	// Copy never mutates, so the widget stays selected. A picture copies as a picture too.
	function copyWidget(): ClipboardTake<SelectedWidget> | null {
		const widget = selectedWidgetOnThisBlock();
		const write = widget && deps.surface.copyRange(widget.inline);
		if (!write || !widget) return null;
		const img = deps.pictureAt(widget.inline.start);
		const image = img && widgetNodeIn(deps.node, widget.inline.start, deps.reading);
		return { write: image ? { ...write, ...pictureCopyOf(image, img) } : write, held: widget };
	}

	// The caret sat outside the text while the widget was selected, so undo returns it to where
	// it was before the selection.
	function removeWidget({ inline, preSelectOffset }: SelectedWidget): Promise<void> {
		return replaceSelectedWidget(deps, inline, '', (edit) => {
			const write = deps.surface.blockEdit.updateBlockContent(
				deps.index,
				edit.raw,
				'literal',
				'join-typing',
				preSelectOffset,
				edit.caret
			);
			if (write.admitted) deps.setPendingCursor(write.caret);
			return write;
		});
	}

	// A cut is a delete, so it goes through the same join rules: in live mode the range can span
	// delimiter runs the user never saw, and a plain splice would print them.
	function removeRange(range: RawRange): void {
		const edit = replaceDrawnRange(deps.node, range, '', deps.storedAs());
		const write = deps.surface.blockEdit.updateBlockContent(
			deps.index,
			edit.raw,
			'literal',
			'join-typing',
			deps.surface.caret.getPreEditOffset(),
			edit.caret
		);
		if (write.admitted) deps.setPendingCursor(write.caret);
	}

	const handlers = deps.surface.clipboard({
		foldReveal: deps.foldRevealBeforeMutation,
		selectionArms: [{ copy: copyWidget, remove: removeWidget }],
		removeRange,
		pasteRange: (selection) => {
			// A selected widget is the selection a paste replaces, and it ends with the paste.
			const widget = selectedWidgetOnThisBlock();
			if (widget === null) return selection ?? { start: 0, end: 0 };
			deps.selection.clearWidget();
			return { ...widget.inline, caretBefore: widget.preSelectOffset };
		}
	});

	return {
		...handlers,
		// Routed to the same handlers a caret-side event reaches, so the reading-mode check, the
		// source hide and the sticky-column reset come along rather than being repeated here.
		claimRootClipboard(event) {
			if (selectedWidgetOnThisBlock() === null) return;
			if (event.type === 'copy') handlers.onCopy(event);
			else if (event.type === 'cut') void handlers.onCut(event);
		}
	};
}
