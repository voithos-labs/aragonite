/**
 * Where the document sits on screen, as a plugin and a host read it through `editor.view`; the
 * editor's own `editor-view.ts` builds it over the rects its menus measure with.
 */
import type { Block } from './doc-view';

/** Where the document sits on screen: every position a document byte, every box a viewport
 *  rect. A block not mounted (scrolled far off) has no box until `reveal` brings it in. A block
 *  read from another editor or a parsed document isn't placed here, as one that left isn't. */
export interface View {
	/** The block's box; null while it isn't mounted, or once it has left the document. */
	boxOf(block: Block): DOMRect | null;
	/** The boxes covering bytes `[from, to)`: one per line of text it crosses, one per cell. */
	boxesOf(range: { readonly from: number; readonly to: number }): readonly DOMRect[];
	/** The caret's box while it sits in one block; null with none, under a range across blocks, at a
	 *  caret between blocks, and in a form field (an input or textarea, yours too) the browser draws. */
	caretBox(): DOMRect | null;
	/** The box the caret would have at byte `at`, placing nothing; null while its block isn't
	 *  mounted, or outside the document. */
	caretBoxAt(at: number): DOMRect | null;
	/** The byte a click at a viewport point would put the caret at, placing nothing; null outside
	 *  the editor, or where such a click places nothing. */
	posAt(point: { readonly x: number; readonly y: number }): number | null;
	/** Scrolls the block, or byte `target`'s block then its character, into view, mounting it first;
	 *  true once it's in view, false for a block that isn't placed (its `from` is -1). */
	reveal(
		target: Block | number,
		options?: { readonly align?: 'nearest' | 'center' | 'start' }
	): Promise<boolean>;
	/** Places `el` at the block's top-left (or a byte's character, else its caret box) through scrolls and
	 *  edits until the returned call or the block isn't placed (typing in it); `gone` hears it come off. */
	overlay(el: HTMLElement, at: Block | number, gone?: () => void): () => void;
	/** Holds `el` where the caret would be at byte `at`, through writes, scrolls and reflows; `gone`
	 *  hears it come off: at `off`, at a load, or as the editor unmounts. */
	pin(el: HTMLElement, at: number, gone?: () => void): Pin;
	/** Runs `measure` now, and again once a write, a mount, a resize or a font load moved the text: it
	 *  reads boxes and returns the write that uses them. Returns the call that stops it. */
	track(measure: () => (() => void) | void): () => void;
}

/** An element `View.pin` holds at a byte, with the caret's height there on it as
 *  `--editor-pin-height`. Text typed at the byte goes before it, and it hides while its place is
 *  off screen. */
export interface Pin {
	/** Holds it at byte `at` of the document as it stands; hidden, if that is outside it, until the
	 *  next `move`. */
	move(at: number): void;
	/** Takes it off; a second call does nothing. */
	off(): void;
}

/** The editor's view, with what its plugins' scoped editors need besides. */
export interface EditorView {
	readonly view: View;
	/** Puts what a host placed ahead of the first render (right after `createEditor`) in the layer. */
	begin(): void;
	/** Takes every pin off, for a new document; the returned call tells each one's `gone`. */
	takePins(): () => void;
	/** Takes everything off, as the editor unmounts. */
	dispose(): void;
}
