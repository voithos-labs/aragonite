/**
 * What an edit does around a wrap, two hidden sides with ordinary text between them. The maker
 * (`components/blocks/wrap/wrap-maker.ts`) puts these rules on its construct's policy row and the
 * core calls them from there, so an app that lists no wrap never loads them.
 */

import type { ContentRange } from '../core/inline';
import type { JoinEndpoint } from '../core/inline/live-edit/live-join';
import type { NodeView } from '../core/node-views';
import type { InlineNode } from '../core/nodes';
import type { RangeRead } from '../selection/range-bytes';
import type { LeafRangeEdit } from './leaf-range-edit';
import type { Reading } from './reading';
import type { StoredAs } from './stored-as';

/** Which wraps a range takes whole. `beyond`: a range drawn over one block, where it covers a wrap's
 *  text and shows more. `covered`: one running on into another block, where it covers the text.
 *  `never`: a delete key's, which takes no text the reader can't see. */
export type WrapTaking = 'beyond' | 'covered' | 'never';

/** The rules a wrap's row carries; each reads a block that holds one. */
export interface WrapRules {
	/** `range` of `node` replaced by `typed`, a wrap it leaves keeping both its sides. */
	replace(
		node: NodeView,
		range: ContentRange,
		typed: string,
		store: StoredAs,
		taking: WrapTaking
	): LeafRangeEdit;
	/** Whether `range` takes everything `node` shows, though it stops short of a hidden side. */
	coversShown(node: NodeView, range: ContentRange, reading: Reading): boolean;
	/** `node` and `range` as a copy or a cut carries them off: less every hidden side it leaves behind. */
	leaving(
		node: NodeView,
		range: ContentRange,
		reading: Reading,
		alone: boolean
	): { node: NodeView; range: ContentRange };
	/** One end of a range across blocks, moved out of a wrap whose text it cuts through. */
	endpoint(end: JoinEndpoint, reading: Reading, side: 'head' | 'tail'): JoinEndpoint;
	/** A split at `offset` inside a wrap's text, moved out of it: the closing side goes to the cut and
	 *  the text from `past` follows it. Null where no wrap's text holds the cut. */
	cut(
		node: NodeView,
		offset: number,
		past: number,
		reading: Reading
	): { raw: string; offset: number } | null;
	/** The keys and the look at the edges of the wraps in one text block, as it stands now. */
	edge(surface: WrapSurface): WrapEdge;
	/** Carried by a wrap that hands other apps its content; absent from one that copies its bytes. */
	copy?: WrapCopy;
}

/** A copy's text, and the editor's own entry beside it. */
export interface Copied {
	text: string;
	own?: string;
}

/** What a paste brings, `shown` the clipboard's text where `text` is the Markdown kept beside it. */
interface Pasted extends Copied {
	readonly plain: boolean;
	readonly shown?: string;
}

/** How a wrap that hands other apps its content copies, and how a paste gets its sides back. */
export interface WrapCopy {
	/** `copied`, the bytes of the range `read` holds, as the clipboard takes them. */
	range(copied: Copied, read: RangeRead, reading: Reading): Copied;
	/** The copy of a stretch of Markdown whole. */
	block(markdown: string, reading: Reading): Copied;
	/** A stretch of a block's text without the sides, in any mode. */
	words(text: string, reading: Reading): string;
	/** `clip` with the Markdown its entry kept, where that says what its text says. */
	paste<Clip extends Pasted>(clip: Clip, reading: Reading): Clip;
}

export interface WrapEdge {
	/** A one-character delete at `caret` facing a wrap with no text: marks it, or takes the marked
	 *  one. False where it faces none. */
	deleteEmpty(caret: number, direction: 'backward' | 'forward'): boolean;
	/** Runs `remove`, a forward delete at `caret`, and keeps the caret on the side of an edge it was
	 *  on. */
	keepingSide<T>(caret: number, remove: () => T): T;
	/** Puts the look on the wrap the next letter joins, and takes it off the others. */
	show(): void;
}

/** The caret's side, as the caret memory keeps it (`caret/edge-affinity.ts :: EdgeAffinity`). */
export type CaretSide = 'outside' | { readonly offset: number } | null;

/** One text block as its wraps' edge reads and writes it (`components/blocks/text/edge-step.ts`). */
export interface WrapSurface {
	getEl(): HTMLElement | null;
	getNode(): NodeView;
	getInlines(): readonly InlineNode[];
	/** The collapsed caret's raw offset, null for a range or no caret. */
	getCaret(): number | null;
	/** The offsets at the caret's place on screen and the one a letter lands at; null where the
	 *  markers show. */
	edges(): {
		seatOffsets(caret: number): readonly number[];
		typingOffset(caret: number, side: CaretSide): number;
	} | null;
	readonly caretMemory: {
		side(): CaretSide;
		sideAtKey(): CaretSide;
		pin(offset: number): void;
	};
	readonly storedAs: () => StoredAs;
	writeText(write: {
		text: string;
		caretAfter: number;
		intent: 'command';
		history: 'entry';
		mode: 'authored';
		source: string;
	}): unknown;
}
