/**
 * The Markdown the range-edit core reads through: the editor's own parse and byte layout, each block
 * kind's facts, and the in-block writes typing makes, so a range edit closes a format run the way
 * typing over the same text does. Built from the editor's `Reading`; the mode comes with each call.
 */

import type { DocumentView, NodeView } from '../core/node-views';
import { getContentRange } from '../core/inline';
import { serialize } from '../core/serializer';
import { cutOutsideWhole } from '../core/inline/live-edit/live-split';
import {
	documentLineEnding,
	isBlankText,
	ownTrailingLineEnding,
	trimTrailingLineEnding
} from '../core/lines';
import { makeBlockNode, metadataIfKind, type AnyBlockKind } from '../core/nodes';
import { codecFromShape, INNER_LINE, type MarkedLines } from '../core/strip-lines';
import { hidesDelimitersAtCaret } from '../presentation-mode';
import { blockFacts, type BlockFacts } from '../schema/block-facts';
import { tryGetBlockKindDescriptor, type WriteMode } from '../schema/block-kind-descriptor';
import { closed as lineClosed, unfinishedReadings } from '../schema/block-openers';
import { readAsOpened } from '../schema/opened-reading';
import type { Reading } from '../schema/reading';
import type { StoredAs } from '../schema/stored-as';
import { legalizeWrite } from '../tree-operations/content-write';
import {
	bytesLeavingLeaf,
	drawnSpan,
	joinLeaves,
	replaceDrawnRange,
	replaceRangeInLeaf,
	type LeafRangeEdit
} from '../tree-operations/leaf-range';
import { splitHalves } from '../tree-operations/node-ops';
import { enteredOut, exitedOut } from '../tree-operations/list/enter-out';
import { openedIn } from '../tree-operations/opened-paragraph';
import { followerMetadata } from '../tree-operations/list/list-builders';
import { numberingOfList } from '../tree-operations/list/ordered-markers';
import {
	blockNodeAt,
	normalizeBodyWrite,
	ownLinesRewritten
} from '../tree-operations/node-primitives';
import { cutKeepingStructure } from '../tree-operations/structural-suffix';
import { escapeMarkdownLiteral } from '../tree-operations/paste/markdown-literal';
import { storedAsAt, storedAsIn, writeTargetAt } from '../tree-operations/stored-as';
import { cellText } from '../core/parsers/table-line';
import { isContentlessItemLine, matchListItem } from '../core/parsers/list';
import { editorHost } from '../tree-operations/fix-up/editor-host';
import { blankLineBelongs } from '../tree-operations/fix-up/joins';
import { waitTakesPair } from '../tree-operations/fix-up/unfinished';
import { changesBetween } from '../tree-operations/byte-changes';
import { applied, runsOf, spliceReading } from '../tree-operations/byte-splice';
import { measured, topsOf, type Measured } from '../tree-operations/top-level-starts';
import { documentLayout, type Layout } from './layout';

export type Mode = 'source' | 'live';

/** A block beside a join a removal leaves: its bytes, and its kind where the removal knows it. */
export interface JoinSide {
	readonly raw: string;
	readonly kind?: string;
	readonly children?: readonly unknown[];
}

/** What a paste joins to a block it cuts: the text `before` the cut and `after` it, and `lead`,
 *  pasted text the second half lands behind on its line where no `after` joins it. */
export interface Joined {
	before: string;
	after: string;
	lead: string;
}

/** A block cut in two for a paste, each half in the block's own bytes: the first ends on a line
 *  ending only where the cut stands at a line's start, the second on none. */
export interface LeafCut {
	head: string;
	tail: string;
	/** Where the text joined to the second half ends in it. */
	at: number;
	/** The block is left with no text. */
	empty: boolean;
}

/** One in-block write, offsets into the block's new bytes. */
export interface LeafWrite {
	bytes: string;
	caret: number;
	/** Where the block's bytes past the written range start. */
	after: number;
}

export interface RangeHost {
	read(source: string): DocumentView;
	layout(doc: DocumentView): Layout;
	facts(kind: string): BlockFacts;
	/** Whether children `index` and `index + 1` of `parent`, left touching, need a blank line to keep
	 *  their readings; `placed` where `lower` was set apart, `stood` the child it was before a removal. */
	parts(
		doc: DocumentView,
		parent: readonly number[],
		index: number,
		upper: JoinSide,
		lower: JoinSide,
		placed: boolean,
		stood: number | null
	): boolean;
	leaf: {
		replace(
			doc: DocumentView,
			path: readonly number[],
			from: number,
			to: number,
			text: string,
			mode: Mode
		): LeafWrite;
		insert(
			doc: DocumentView,
			path: readonly number[],
			at: number,
			text: string,
			mode: Mode
		): LeafWrite;
		/** The block at `head.path` cut at its offset, with the text of the block at `tail.path` from
		 *  its offset joined on: the tail's own syntax (a setext underline) goes, the head's stays. */
		join(
			doc: DocumentView,
			head: { path: readonly number[]; offset: number },
			tail: { path: readonly number[]; offset: number },
			mode: Mode
		): LeafWrite;
		/** The block with `[from, to)` written over by the joined text, then cut in it as a split cuts
		 *  it: structure past the text stays with the first half, a hidden format run closes and reopens. */
		cut(
			doc: DocumentView,
			path: readonly number[],
			from: number,
			to: number,
			joined: Joined,
			mode: Mode
		): LeafCut;
		/** The block with a line break at `at`, as its last line ending ends text pasted there: a
		 *  split's cut where a run closes at `at`, so the run closes before the break; else as written. */
		broken(doc: DocumentView, path: readonly number[], at: number, mode: Mode): LeafWrite;
		/** The block holding `raw`, its caret at `caret`, as its write rule stores text typed there,
		 *  as a shown source's draft lands: a one-line `$$` given a line break takes fence lines. */
		typed(doc: DocumentView, path: readonly number[], raw: string, caret: number): LeafWrite;
		/** The bytes `[from, to)` of the block carry out of it, a format run they cut closed; `alone`
		 *  where they are the whole range, not one end of a range across blocks. */
		carried(
			doc: DocumentView,
			path: readonly number[],
			from: number,
			to: number,
			mode: Mode,
			alone: boolean
		): string;
		/** The part of `[from, to)` a gesture over it takes, as the block's own write reads a drawn
		 *  range: a live range over a title row's whole text leaves its name out. */
		drawn(
			doc: DocumentView,
			path: readonly number[],
			from: number,
			to: number,
			mode: Mode
		): { start: number; end: number };
	};
	/** What the item Enter opens after the list item at `path` starts with: its marker one on, and
	 *  an unchecked box where it has a box. */
	itemAfter(doc: DocumentView, path: readonly number[]): string;
	/** Enter on the block at `path` where it takes it out (an item out of its list, an empty last
	 *  paragraph out of its quote): the bytes and caret byte the editor's Enter leaves; else null. */
	enterOut(doc: DocumentView, path: readonly number[]): { source: string; caret: number } | null;
	/** An empty paragraph opened as child `index` of the block at `parent`, as the caret between
	 *  blocks opens one: the bytes and its line's byte; null where `parent` holds no blocks. */
	openedAt(
		doc: DocumentView,
		parent: readonly number[],
		index: number
	): { source: string; caret: number } | null;
	/** `text` escaped so a block that reads Markdown shows every character of it: Paste as plain
	 *  text. A block whose text is literal takes the text as written, which the core checks. */
	escaped(text: string): string;
	/** `text` as the body of each container from the block at `path` up takes it: a line that would
	 *  close one of them comes in escaped. */
	inBodies(doc: DocumentView, path: readonly number[], text: string): string;
	/** The fence a block's bytes open: lines the editor's grammar opens and closes, or the body its
	 *  kind declares (`bodyRange`) between syntax on its one line, as `$$x^2$$`; null for none. */
	fence(node: NodeView): Fence | null;
	/** Where the text of the line holding `at` starts from `at`, past the markers of the grammar's
	 *  marked containers, in any order, spaces and tabs free between them. */
	pastMarkers(text: string, at: number): number;
	/** Whether `line` already keeps two blocks inside containers of `kinds` (outermost first) apart:
	 *  blank past one marker of each, or holding only markers no paragraph runs into (a quote's). */
	blankIn(kinds: readonly string[], line: string): boolean;
	/** `raw`, the bytes of the container at `path` once an edit in its body landed, with its own lines
	 *  as its kind writes them around that body: a `:::` fence one colon past a closing line in it. */
	rewritten(doc: DocumentView, path: readonly number[], raw: string): string;
}

/** The host a paste reads through: the range host, and the editor's paste transforms. */
export interface PasteHost extends RangeHost {
	/** `text`, a clipboard read as `blocks`, as the paste transforms rewrite it, or `text` itself.
	 *  The core calls it at most once per paste, and never where the clipboard lands unread as text. */
	transformPaste(text: string, blocks: DocumentView): string;
}

export interface Fence {
	/** Where the body starts in the block's bytes. */
	body: number;
	/** Where the body ends: before the closing line's line ending, or the closer on its line. */
	end: number;
	/** Where the closing syntax starts; null while nothing closes the fence. */
	closer: number | null;
	/** The block is one line, its closer on the body's line rather than a line of its own. */
	oneLine: boolean;
	/** Whether offset `at` of the block's bytes is in its closer: from the closing line's start, even
	 *  where no body line comes before it, or past the body on a one-line block. */
	inCloser(at: number): boolean;
	/** Whether a line written into the body could close the fence. */
	mayClose(line: string): boolean;
}

/** The editor's own document, whose bytes are `source`; its layout, when given, is laid out already. */
export interface CurrentDocument {
	source: string;
	measured: Measured;
	layout?: Layout;
}

const parsedIn = (reading: Reading, source: string) =>
	readAsOpened(source, { grammar: reading.grammar, scope: 'document' });

/** `source` read off `now`, with starts that measured only the blocks it changes. */
function readOff(reading: Reading, now: CurrentDocument, source: string): Measured {
	if (source === now.source) return now.measured;
	// No bytes parse to no block, where the splice keeps an emptied document one paragraph; and the
	// splice has no block to read off in a document with no bytes.
	if (source === '' || now.source === '') return measured(parsedIn(reading, source));
	const changes = changesBetween(now.source, source);
	const read = spliceReading(now.measured, now.source, changes, reading.grammar);
	if (!read) return now.measured;
	// Off the plain list, so the blocks the bytes leave alone are copied without a read each.
	const doc = applied({ ...now.measured.doc, children: topsOf(now.measured) }, read);
	return { doc, starts: now.measured.starts.after(doc, runsOf(read.windows)) };
}

/** The host over `reading`. With `current`, the editor's own tree answers a read of its own bytes,
 *  and a read of other bytes reads again only the blocks they change; the core writes to neither. */
export function rangeHost(reading: Reading, current?: CurrentDocument): RangeHost {
	// The editor's reading at the moment of the write, in the gesture's mode.
	const readingIn = (mode: Mode): Reading => ({
		grammar: reading.grammar,
		resolver: reading.resolver,
		resolverSignature: reading.resolverSignature,
		resolverEpoch: reading.resolverEpoch,
		mode: () => mode,
		hidesDelimitersAtCaret: () => hidesDelimitersAtCaret(mode)
	});
	const leafAt = (doc: DocumentView, path: readonly number[]) => {
		const node = blockNodeAt(doc, path);
		if (!node || node.children?.length) throw new Error(`no text block at [${path.join(',')}]`);
		return node;
	};
	// An in-block write as the block stores it: its kind's write rule, then its container's (a fence
	// grows past a fence line written into its body), with the offsets carried through that rule.
	const stored = (
		doc: DocumentView,
		path: readonly number[],
		edit: Pick<LeafRangeEdit, 'raw' | 'caret' | 'afterRange'>,
		mode: WriteMode = 'literal'
	): LeafWrite => {
		const { holder, index } = writeTargetAt(doc, path);
		const legal = legalizeWrite(holder, index, edit.raw, mode, reading.grammar);
		const row = blockNodeAt(doc, path.slice(0, -1));
		// A row writes a cell's edge spaces as padding, so the cell keeps its text without them.
		const bytes = row && blockFacts(row.kind).lines === 'cells' ? cellText(legal.text) : legal.text;
		const lead = legal.text.indexOf(bytes);
		const at = (offset: number) => Math.min(Math.max(offset - lead, 0), bytes.length);
		return {
			bytes,
			caret: at(legal.storedOffset(edit.caret)),
			after: at(legal.storedOffset(edit.afterRange))
		};
	};
	let currentLayout: Layout | undefined;
	// Each document read off the current one, with starts that measured only its new blocks.
	const reread = new WeakMap<DocumentView, Measured>();
	const readFrom = (now: CurrentDocument, source: string): DocumentView => {
		const read = readOff(reading, now, source);
		if (read !== now.measured) reread.set(read.doc, read);
		return read.doc;
	};
	// Each document the gesture read, by its bytes: it reads one answer more than once, and Enter's
	// own write hands over the tree it built (`enterOut`).
	const known = new Map<string, DocumentView>();
	const read = (source: string): DocumentView => {
		let tree = known.get(source);
		if (!tree) {
			tree = current ? readFrom(current, source) : parsedIn(reading, source);
			known.set(source, tree);
		}
		return tree;
	};
	return {
		read,
		layout: (doc) =>
			doc === current?.measured.doc
				? (currentLayout ??= current.layout ?? documentLayout(current.measured))
				: documentLayout(reread.get(doc) ?? measured(doc)),
		facts: blockFacts,
		parts(doc, parent, index, upper, lower, placed, stood) {
			const fixUp = editorHost(reading.grammar);
			const owner = (parent.length > 0 && blockNodeAt(doc, parent)) || undefined;
			const block = (side: JoinSide, at: number) => {
				if (side.kind !== undefined) return { ...side, kind: side.kind, leadingTrivia: '' };
				const read = owner ? fixUp.readInSlot(owner, at, side.raw) : fixUp.readOpened(side.raw);
				return read.children[0] && { ...read.children[0], leadingTrivia: '' };
			};
			const up = block(upper, index);
			const down = block(lower, index + 1);
			const lineEnding = documentLineEnding(doc);
			const slot = { owner, index, lineEnding };
			const role = placed ? 'placed' : 'rewritten';
			if (!up || !down) return false;
			if (blankLineBelongs(fixUp, slot, up, down, role, false)) return true;
			if (stood === null) return false;
			const list = owner
				? { owner, children: owner.children ?? [], lineEnding }
				: { children: doc.children, suffix: doc.suffix, lineEnding };
			return waitTakesPair(list, index, stood, [up, down], fixUp);
		},
		leaf: {
			replace(doc, path, from, to, text, mode) {
				const store = storedAsAt(doc, path, readingIn(mode));
				const edit = replaceDrawnRange(leafAt(doc, path), { start: from, end: to }, text, store);
				return stored(doc, path, edit);
			},
			insert(doc, path, at, text, mode) {
				const store = storedAsAt(doc, path, readingIn(mode));
				const edit = replaceRangeInLeaf(leafAt(doc, path), { start: at, end: at }, text, store);
				return stored(doc, path, edit);
			},
			join(doc, head, tail, mode) {
				const store = storedAsAt(doc, head.path, readingIn(mode));
				const { raw, seam } = joinLeaves(
					{ node: leafAt(doc, head.path), offset: head.offset },
					{ node: leafAt(doc, tail.path), offset: tail.offset },
					'',
					store,
					documentLineEnding(doc)
				);
				return stored(doc, head.path, { raw, caret: seam, afterRange: seam });
			},
			cut(doc, path, from, to, joined, mode) {
				const ended = /\r?\n$/.exec(joined.after)?.[0];
				if (!ended) return cutAt(doc, path, from, to, joined, mode);
				// A last line ending the second half's joined text brings breaks that half after the text.
				const after = joined.after.slice(0, -ended.length);
				const cut = cutAt(doc, path, from, to, { ...joined, after }, mode);
				const { holder, index } = writeTargetAt(doc, path);
				const kind = cut.head === '' ? leafAt(doc, path).kind : 'paragraph';
				const lineEnding = 'lineEnding' in holder ? holder.lineEnding : documentLineEnding(doc);
				const half = makeBlockNode({ kind, leadingTrivia: '', raw: cut.tail + lineEnding });
				const store = storedAsIn(holder, index + 1, readingIn(mode), kind);
				const line = brokenAt(doc, path, half, cut.at, store);
				return { ...cut, tail: trimTrailingLineEnding(line.raw), at: line.caret };
			},
			broken(doc, path, at, mode) {
				const node = leafAt(doc, path);
				const line = brokenAt(doc, path, node, at, storedAsAt(doc, path, readingIn(mode)));
				return { bytes: line.raw, caret: line.caret, after: line.caret };
			},
			typed: (doc, path, raw, caret) =>
				stored(doc, path, { raw, caret, afterRange: caret }, 'authored'),
			carried(doc, path, from, to, mode, alone) {
				const store = storedAsAt(doc, path, readingIn(mode));
				return bytesLeavingLeaf(leafAt(doc, path), { start: from, end: to }, store, alone);
			},
			drawn(doc, path, from, to, mode) {
				const store = storedAsAt(doc, path, readingIn(mode));
				return drawnSpan(leafAt(doc, path), { start: from, end: to }, store);
			}
		},
		itemAfter(doc, path) {
			const own = metadataIfKind(blockNodeAt(doc, path)!, 'listItem') ?? undefined;
			const follower = followerMetadata(own, numberingOfList(blockNodeAt(doc, path.slice(0, -1))!));
			return follower.marker + (follower.taskMarker ?? '');
		},
		enterOut(doc, path) {
			const item = blockNodeAt(doc, path)?.kind === 'listItem';
			const out = (item ? enteredOut : exitedOut)(doc, path, reading.grammar);
			if (!out) return null;
			const layout = documentLayout(measured(out.doc));
			let block = layout.block(out.caret);
			while (block && !block.text) block = layout.block([...block.path, 0]);
			if (!block?.text) return null;
			const source = serialize(out.doc);
			known.set(source, out.doc);
			return { source, caret: block.text.from };
		},
		openedAt(doc, parent, index) {
			const out = openedIn(doc, parent, index, reading.grammar);
			const block = out && documentLayout(measured(out)).block([...parent, index]);
			if (!out || !block?.text) return null;
			const source = serialize(out);
			known.set(source, out);
			return { source, caret: block.text.from };
		},
		escaped: escapeMarkdownLiteral,
		inBodies(doc, path, text) {
			const ending = documentLineEnding(doc);
			return path.reduceRight(
				(out, _, depth) =>
					normalizeBodyWrite(blockNodeAt(doc, path.slice(0, depth + 1)) ?? undefined, out, ending),
				text
			);
		},
		fence(node) {
			const { raw } = node;
			const body = raw.indexOf('\n') + 1;
			// A fence's opening line alone waits on the line that closes it.
			const fence =
				body > 0 &&
				lineClosed(unfinishedReadings(reading.grammar)).find((r) => r.notFinal(raw.slice(0, body)));
			if (!fence) return oneLineFence(node);
			const last = raw.lastIndexOf('\n', raw.length - 2) + 1;
			const closer = last >= body && !fence.notFinal(raw) ? last : null;
			const end =
				closer === null
					? trimTrailingLineEnding(raw).length
					: closer - (raw[closer - 2] === '\r' ? 2 : 1);
			return {
				body,
				end: Math.max(body, end),
				closer,
				oneLine: false,
				inCloser: (at) => closer !== null && at >= closer,
				mayClose: fence.mayClose
			};
		},
		pastMarkers(text, at) {
			const shapes = reading.grammar.markedLines();
			const interrupts = (rest: string) => reading.grammar.interruptsParagraph(rest);
			// G1.264: a marker that can't interrupt a paragraph, under one that runs on, is its lazy text.
			const lazy = (n: number, rest: string) =>
				paragraphRunsOn(text, at, n, shapes, interrupts) && !interrupts(rest);
			return at + pastMarkerRun(lineFrom(text, at), () => shapes, lazy).at;
		},
		blankIn(kinds, line) {
			const own = kinds.flatMap((kind) => {
				const lines = tryGetBlockKindDescriptor(kind as AnyBlockKind)?.lines;
				return lines?.shape === 'marked' ? [lines] : [];
			});
			const rest = line.slice(pastMarkerRun(line, (n) => own.slice(n, n + 1)).at);
			if (rest === '') return true;
			const shapes = reading.grammar.markedLines();
			return (
				pastMarkerRun(rest, () => shapes).at === rest.length &&
				reading.grammar.interruptsParagraph(rest)
			);
		},
		rewritten: (doc, path, raw) => ownLinesRewritten(blockNodeAt(doc, path)!, raw, reading.grammar)
	};

	/** `node`, read at `path`'s slot through `store`, broken at `at`: a split's cut where the split
	 *  closes a run there, so the break lands past it, else the break as written; `caret` past it. */
	function brokenAt(
		doc: DocumentView,
		path: readonly number[],
		node: NodeView,
		at: number,
		store: StoredAs
	): { raw: string; caret: number } {
		const { holder } = writeTargetAt(doc, path);
		const owner = 'owner' in holder ? holder.owner : undefined;
		const lineEnding = 'lineEnding' in holder ? holder.lineEnding : documentLineEnding(doc);
		const ending = ownTrailingLineEnding(node.raw);
		const written = trimTrailingLineEnding(node.raw).slice(at);
		// Both lines stay one block's, so each is read where that block lands.
		const halves = splitHalves(node, at, owner, lineEnding, {
			first: store,
			second: store,
			behind: ''
		});
		const line = trimTrailingLineEnding(halves.firstRaw);
		// What the split moved in front of the break is a closer; a line break it dropped is not.
		const own = node.raw.slice(0, at);
		const closer = line.startsWith(own) ? line.slice(at) : '';
		const closes = closer !== '' && written.startsWith(closer);
		const head = closes ? line : own;
		const after = written.slice(closes ? closer.length : 0);
		return { raw: head + '\n' + after + ending, caret: head.length + 1 };
	}

	/** `RangeHost.leaf.cut` for joined text that brings no line ending of its own at its end. */
	function cutAt(
		doc: DocumentView,
		path: readonly number[],
		from: number,
		to: number,
		{ before, after, lead }: Joined,
		mode: Mode
	): LeafCut {
		const node = leafAt(doc, path);
		const reading = readingIn(mode);
		const store = storedAsAt(doc, path, reading);
		// Plain text either side is typed as one run and cut in the middle, so both halves take
		// the caret's format; text that brings format characters joins the second half after the cut.
		const together = after !== '' && !/[*_~`[\]<\\]/.test(before + after);
		const text = together ? before + after : before;
		const last = together ? after.length : 0;
		// With no text to join, the range leaves as a removal takes it, the block's kind kept.
		const over = (leaf: typeof node, start: number, end: number) =>
			text !== '' && start < end
				? replaceDrawnRange(leaf, { start, end }, text, store)
				: replaceRangeInLeaf(leaf, { start, end }, text, store);
		let edit = over(node, from, to);
		const torn = () =>
			text !== '' &&
			reading.hidesDelimitersAtCaret() &&
			cutOutsideWhole({ ...node, raw: edit.raw }, edit.caret - last, reading) !== edit.caret - last;
		// A construct that splits whole takes the paste at its nearer edge, never torn around it,
		// even where the pasted text would unmake it (an emoji's name, a space in a URL).
		const atCaretInWhole =
			text !== '' &&
			from === to &&
			reading.hidesDelimitersAtCaret() &&
			cutOutsideWhole(node, from, reading) !== from;
		const moved = atCaretInWhole || torn();
		if (moved) {
			const gone = replaceRangeInLeaf(node, { start: from, end: to }, '', store);
			const kept = { ...node, raw: gone.raw };
			const edge = cutOutsideWhole(kept, gone.caret, reading);
			edit = over(kept, edge, edge);
		}
		// Where the joined text itself grew such a construct around the cut, the cut stays literal.
		const cutIn = moved && torn() ? readingIn('source') : reading;
		const at = edit.caret - last;
		const write =
			text === '' && from === to
				? { bytes: node.raw, caret: from, after: from }
				: stored(doc, path, { raw: edit.raw, caret: at, afterRange: edit.caret });
		const written = { ...node, raw: write.bytes };
		const content = getContentRange(written);
		const { holder, index } = writeTargetAt(doc, path);
		const owner = 'owner' in holder ? holder.owner : undefined;
		const lineEnding = 'lineEnding' in holder ? holder.lineEnding : documentLineEnding(doc);
		// A half parted from its line can read as its container's own syntax (a closing tag
		// alone), so each takes the container's write rule for its body, as a split's halves do.
		const inBody = (cut: LeafCut): LeafCut => {
			const rule = owner && tryGetBlockKindDescriptor(owner.kind)?.bodyWrite;
			if (!rule) return cut;
			const ctx = { node: owner, mode: 'literal' as const, lineEnding };
			return {
				...cut,
				head: rule.normalize(cut.head, ctx),
				tail: rule.normalize(cut.tail, ctx),
				at: rule.mapOffset(cut.tail, cut.at, ctx)
			};
		};
		// The cut by the block's bytes, its structure kept; a line ending the cut stands before
		// stays the first half's line's unless text joins the second half in front of it.
		const cut = cutKeepingStructure(written, write.caret);
		let [head, tail] = [cut.head, after === '' ? cut.rest.replace(/^\r?\n/, '') : cut.rest];
		if (cutIn.hidesDelimitersAtCaret()) {
			const halves = splitHalves(written, write.caret, owner, lineEnding, {
				first: storedAsAt(doc, path, cutIn),
				second: storedAsIn(holder, index + 1, cutIn, node.kind),
				behind: lead
			});
			if (halves.reopened)
				[head, tail] = [halves.firstRaw, halves.secondRaw].map(trimTrailingLineEnding);
		}
		if (after === '') return inBody({ head, tail, at: 0, empty: content.start === content.end });
		// The second half ends on the block's text from the cut on, wherever it reopened.
		const kept = trimTrailingLineEnding(write.bytes).slice(write.caret, content.end);
		const seam = kept === '' ? tail.length : Math.max(tail.lastIndexOf(kept), 0);
		if (together) return inBody({ head, tail, at: seam + write.after - write.caret, empty: false });
		const ending = ownTrailingLineEnding(node.raw);
		const half =
			head === ''
				? { ...node, raw: tail + ending }
				: makeBlockNode({ kind: 'paragraph', leadingTrivia: '', raw: tail + ending });
		const second = storedAsIn(holder, index + 1, reading, half.kind);
		const joined = replaceRangeInLeaf(half, { start: seam, end: seam }, after, second);
		tail = trimTrailingLineEnding(joined.raw);
		return inBody({ head, tail, at: joined.caret, empty: false });
	}
}

/** The fence of a block on one line whose kind declares its body between syntax on that line, as a
 *  one-line `$$x^2$$`: its closer shares the body's line, and no line written in can close it. */
function oneLineFence(node: NodeView): Fence | null {
	const text = trimTrailingLineEnding(node.raw);
	if (/[\r\n]/.test(text) || blockFacts(node.kind).body !== 'literal') return null;
	const declared = tryGetBlockKindDescriptor(node.kind)?.bodyRange?.(node);
	if (!declared || declared.start === 0 || declared.end >= text.length) return null;
	const { start, end } = declared;
	return {
		body: start,
		end,
		closer: end,
		oneLine: true,
		inCloser: (at) => at > end,
		mayClose: () => false
	};
}

/** The line of `text` starting at `at`, its ending left off. */
function lineFrom(text: string, at: number): string {
	const end = text.indexOf('\n', at);
	return text.slice(at, end < 0 ? text.length : end).replace(/\r$/, '');
}

/** Where `line`'s text starts past its markers (the `n`th read by `shapes(n)`), how many, and where
 *  the last one ends; a marker `lazy` calls lazy text ends the run. */
function pastMarkerRun(
	line: string,
	shapes: (n: number) => readonly MarkedLines[],
	lazy?: (n: number, rest: string) => boolean
): { at: number; markers: number; marked: number } {
	let at = 0;
	let marked = 0;
	for (let n = 0; ; n++) {
		while (line[at] === ' ' || line[at] === '\t') at++;
		const rest = line.slice(at);
		let width = 0;
		for (const shape of shapes(n)) {
			const read = codecFromShape(shape).read(rest, INNER_LINE);
			if (read?.prefix && !read.lazy) {
				width = read.prefix.length;
				break;
			}
		}
		if (width === 0 || lazy?.(n, rest)) return { at, markers: n, marked };
		at += width;
		marked = at;
	}
}

// Past this many lines up, a paragraph is taken not to run on: the marker reads as it always did.
const PARAGRAPH_LOOKBACK = 64;
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
const DEFINITION_START = /^ {0,3}\[[^\]]+\]:/;
const THEMATIC_BREAK = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** Whether the lines above `at`, back to a blank line, are one paragraph at most `n` markers deep:
 *  no heading underline, indented code, definition, table row, list item, or line at another depth. */
function paragraphRunsOn(
	text: string,
	at: number,
	n: number,
	shapes: readonly MarkedLines[],
	interrupts: (rest: string) => boolean
): boolean {
	let end = at - 1;
	let depth = -1;
	let first = { rest: '', indent: '' };
	for (let i = 0; i < PARAGRAPH_LOOKBACK && end >= 0 && text[end] === '\n'; i++) {
		const start = text.lastIndexOf('\n', end - 1) + 1;
		const line = text.slice(start, end).replace(/\r$/, '');
		const run = pastMarkerRun(line, () => shapes);
		const rest = line.slice(run.at);
		// Under a blank line, a line indented two or more may be a loose list item's paragraph.
		if (isBlankText(rest)) return depth >= 0 && opensParagraph(first, 2);
		if (depth < 0) {
			if (run.markers > n || interrupts(rest)) return false;
			depth = run.markers;
		} else if (run.markers !== depth || interrupts(rest))
			return interrupts(rest) && !opensItem(rest) && opensParagraph(first, 4);
		if (SETEXT_UNDERLINE.test(rest) || rest.includes('|')) return false;
		first = { rest, indent: line.slice(run.marked, run.at) };
		end = start - 1;
	}
	return end < 0 && depth >= 0 && opensParagraph(first, 4);
}

/** Whether a first line, indented under `deepest` past its markers, opens its container's own
 *  paragraph, which a lazy marker line can join: not code, a definition or a list item's. */
const opensParagraph = (first: { rest: string; indent: string }, deepest: number): boolean =>
	first.indent.length < deepest &&
	!first.indent.includes('\t') &&
	!opensItem(first.rest) &&
	!DEFINITION_START.test(first.rest);

/** Whether `rest` opens a list item with text, so the paragraph it starts is the item's. */
const opensItem = (rest: string): boolean =>
	matchListItem(rest) !== null && !isContentlessItemLine(rest) && !THEMATIC_BREAK.test(rest);
