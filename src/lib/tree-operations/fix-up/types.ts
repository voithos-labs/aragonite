// What the list fix-up takes and returns, and what it asks the block parser. The fix-up never
// writes into what it is handed; it returns a patch over one list of sibling blocks.
import type { CstNode, Document } from '../../core/nodes';
import type { NodeView } from '../../core/node-views';
import type { LineEnding } from '../../core/lines';
import type { ContainerBodyWrap } from '../../core/parser';
import type { ClosedInGrammar, GrammarReading } from '../../schema/block-openers';
import type { StrandedBreak } from '../stranded-breaks';

/** One list of sibling blocks: the document's top level, or a container's body. */
export interface SiblingList {
	/** The container this list is the body of; absent for the document's own list. */
	readonly owner?: CstNode;
	readonly children: readonly CstNode[];
	/** The document's blank lines after its last block, on the document's list only. */
	readonly suffix?: string;
	readonly lineEnding: LineEnding;
}

/** Where an edit spliced the list, in the positions the list had before the edit. */
export interface Splice {
	readonly at: number;
	readonly removed: number;
	readonly added: number;
	/** For a placed block (by its index among `added`), the removed block it continues. */
	readonly keeps?: Readonly<Record<number, number>>;
}

/** What an edit did to a list, which arrives after the edit and before any fix-up. */
export interface ListEdit {
	/** The list before the edit; absent only for a typed write. */
	readonly before?: readonly CstNode[];
	/** The positions the edit spliced, or null when it wrote a block in place. */
	readonly span: Splice | null;
	readonly written?: { readonly index: number; readonly previous: CstNode; readonly text: string };
	/** Where a moved block stands, and the lower block of the pair the move left touching. */
	readonly moved?: { readonly to: number; readonly uncovered: number | null };
	/** A block deleted, on its own or after its text joined the block above. */
	readonly removed?: true;
	/** An open last line the edit left takes its ending from the blank lines below it, adding no
	 *  byte: a splice below a commit's own list keeps the bytes it was handed. */
	readonly endingsFromBelow?: true;
}

/** A block of a list and a byte offset into its `raw`. */
export interface Caret {
	readonly index: number;
	readonly offset: number;
}

/** Replace `children[at, at + removed)` of the list as given with `blocks`; every block outside
 *  that window stays the object it was. */
export interface ListResult {
	at: number;
	removed: number;
	blocks: CstNode[];
	/** For each of `blocks`, the position in the list as given whose block it continues, or -1. */
	keeps: number[];
	innerPrefix?: string;
	innerSuffix?: string;
	suffix?: string;
	caret?: Caret;
	/** Where the first byte of a written block's bytes ended up. */
	writtenStart?: Caret;
	movedTo?: number;
	/** Offsets into a write's text of the bytes the fix-up took out of it. */
	dropped?: number[];
}

export interface KindTraits {
	/** Present when the kind's body sits between fence lines of its own. */
	bodyWrap?: ContainerBodyWrap;
	/** The kind of the title row a container keeps as its first child, when it keeps one. */
	titleRowKind?: string;
	/** The kind holds blocks of its own. */
	container: boolean;
	/** The kind has no reading of its own bytes alone (a title row only its container writes). */
	contextDependent: boolean;
	/** A container whose children are its lines, each behind its marker (a quote). */
	stripContainer: boolean;
	/** A strip container marked on its first line only (a list item), so its blank lines are bare. */
	firstLineMarker: boolean;
	/** A table or a table row, whose cells sit inside one line. */
	grid: boolean;
}

/** What a look for a wait reads of a block. */
export type Held = Pick<CstNode, 'raw' | 'leadingTrivia' | 'kind'>;

/** The block parser the fix-up reads with; every answer is the parser's own. */
export interface Host {
	readOpened(text: string): Document;
	/** `text` read as block `index` of `owner`'s body reads it (behind a task marker, say). */
	readInSlot(owner: NodeView | undefined, index: number, text: string): Document;
	/** Whether a table right above a block with these bytes takes its first line as a row. */
	continuesTableAbove(raw: string): boolean;
	readingsThatMayChange(): readonly GrammarReading[];
	/** The readings a line below closes under which `block` waits (`schema/block-openers.ts`). */
	closedWaitsOf(
		block: Pick<CstNode, 'raw' | 'kind'>,
		readings: readonly GrammarReading[]
	): readonly ClosedInGrammar[];
	/** The topmost of the `count` blocks above that a line of `written` closes, or -1
	 *  (`schema/block-openers.ts :: waitingAboveClosedBy`). */
	waitingAboveClosedBy(
		written: readonly string[],
		above: (i: number) => Pick<CstNode, 'raw' | 'kind'>,
		count: number
	): number;
	/** The topmost block above `at` left waiting where block `at` starts, by a reading no line
	 *  closes, with a wait that runs on into it; -1 for none (`schema/block-openers.ts`). */
	waitingInto(block: (i: number) => Held, at: number, floor: number): number;
	/** Where a read has to run on to: the last block from `from` that a wait still open past the
	 *  end of `read` can reach, or -1 when none of it waits (`schema/block-openers.ts`). */
	waitRunsPast(
		read: readonly Held[],
		block: (i: number) => Held,
		from: number,
		last: number
	): number;
	kindTraits(kind: string): KindTraits;
	/** A copy of a container whose `raw` was rewritten from `rawBefore`, its metadata read again. */
	containerAfterRewrite(node: CstNode, rawBefore: string): { node: CstNode };
	/** Whether two lists read as one list once nothing parts them (their facing items' markers). */
	listsContinue(upper: CstNode, lower: CstNode): boolean;
	/** The child holding a container's last line, or -1 when its own bytes do. */
	childWithLastLine(node: CstNode): number;
	/** Whether a container's bytes end on a line of its own that holds no text (a quote's `>`). */
	endsOnOwnBlankLine(node: CstNode): boolean;
	/** The hard breaks an edit from blocks `before` to blocks `after` stranded. */
	strandedBreaks(before: readonly CstNode[], after: readonly CstNode[]): readonly StrandedBreak[];
}
