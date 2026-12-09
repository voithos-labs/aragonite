/**
 * View-only annotations layered over the rendered document, stored per block: what a plugin's
 * paint and the find bar lay down. They never enter the CST; the overlays and inline widgets
 * read them.
 */

import type { PluginView } from '../plugin-view';

export interface MarkDecoration {
	type: 'mark';
	path: number[];
	start: number;
	end: number;
	class: string;
	attrs?: Record<string, string>;
	interactive?: MarkInteractions;
}

/** Where a hovered mark sits, in viewport coordinates: `anchor` is the rect the pointer entered,
 *  `rects` every rect the mark paints (one per visual line, or a table cell's whole cell). */
export interface MarkHover {
	anchor: DOMRect;
	rects: DOMRect[];
}

interface MarkHandlers {
	onClick: (dec: MarkDecoration, ev: MouseEvent) => void;
	/** `hover` when the pointer enters the mark, `null` once the hover ends. */
	onHover: (dec: MarkDecoration, hover: MarkHover | null) => void;
	/** Run by the `decorations.activateAtCaret` command when the caret is in the mark; `anchor`
	 *  is the mark's rect on the caret's line. */
	onActivate: (dec: MarkDecoration, ctx: { anchor: DOMRect }) => void;
}

/**
 * A mark's handlers, at least one. A mark with `onClick` takes the click; a hover-only mark lets
 * it through to the text. A hover ends once: the pointer leaves the mark (into your popup too),
 * or the mark is removed, scrolled away, or goes with its document or editor. Its `null` says
 * only that the hover is over; whether a popup closes is up to you.
 */
export type MarkInteractions =
	| (Pick<MarkHandlers, 'onClick'> & Partial<MarkHandlers>)
	| (Pick<MarkHandlers, 'onHover'> & Partial<MarkHandlers>)
	| (Pick<MarkHandlers, 'onActivate'> & Partial<MarkHandlers>);

export interface WidgetDecoration {
	type: 'widget';
	path: number[];
	offset: number;
	side?: 'before' | 'after'; // default 'after'
	widget: DecorationWidgetSpec;
}
export interface ReplaceDecoration {
	type: 'replace';
	path: number[];
	start: number;
	end: number;
	widget?: DecorationWidgetSpec; // absent: renders a `class` span with no content
	class?: string;
}
export interface BlockDecoration {
	type: 'block';
	path: number[];
	class?: string;
	attrs?: Record<string, string>;
	badge?: DecorationWidgetSpec;
}
export type Decoration = MarkDecoration | WidgetDecoration | ReplaceDecoration | BlockDecoration;

/** A widget at the same position (and class, for a `replace`) keeps its view, which gets `update`
 *  with the new decoration; vary `class` to mount a new one. */
export interface DecorationWidgetSpec {
	view: PluginView<{ decoration: Decoration }>;
}
