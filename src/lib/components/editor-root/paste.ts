/**
 * The editor's one paste entry: a paste event, a menu's Paste, a drop from outside, `insertMarkdown`
 * and `importImages` at a slot a caller names all end here. It makes the one clipboard read, holds
 * where the paste goes (a range, a gap caret, a block's own answer, a block held whole, a named slot,
 * a box that takes it as children) and hands both to the range-edit core. A text field inside the
 * root, a block with no answer and an event something else already handled keep the browser's paste.
 * Every picture import starts here too, listed in the box it lands in until it settles.
 */

import { claimsBodyChord, isFormField } from '../../active-editor';
import type { BlockComponent, PreparedPaste } from '../../block-component';
import {
	isEditorCopy,
	readPasteEvent,
	scriptedClip,
	type ClipboardRead
} from '../../browser/clipboard';
import type { BlockElLookup } from '../../caret/block-el-lookup';
import { docPathFrom } from '../../core/coordinate-spaces';
import { isBlankText, trimTrailingLineEnding } from '../../core/lines';
import type { DocumentStamps } from '../../editor-actions/commit/document-stamp';
import type { FollowWrites } from '../../editor-actions/commit/edit-changes';
import { byHost, emitClipboardError, type EditorEvents } from '../../editor-events';
import type { PasteImageHook } from '../../host-hooks';
import {
	heldSpan,
	pasteInBlock,
	pasteThroughCore,
	type PasteContext
} from '../../selection/cross-block/range-paste';
import { findSurfacePathForElement } from '../../selection/path-lookup';
import {
	byteOfGap,
	gapAtByte,
	holdBoundary,
	pointAtByte,
	placeAfterBlock,
	placeOfGap,
	slotGap,
	slotOfGap,
	type HeldEnds,
	type HeldPlace,
	type HeldRange,
	type PasteAim
} from '../../selection/range-bytes';
import { pathsEqual } from '../../selection/path-math';
import { titleRowOwner } from '../../selection/range-coverage';
import type { EditorSelection, SelectionPoint } from '../../selection/primitives';
import type { SelectionState } from '../../selection/selection-state.svelte';
import { isWholeBlockInputProxy } from '../../selection/whole-block-input';
import type { GapCaretPosition } from '../../selection/gap-caret';
import { mapPos } from '../../tree-operations/byte-changes';
import { blockNodeAt } from '../../tree-operations/node-primitives';
import { blockFacts, holdsLiteralBody } from '../../schema/block-facts';
import { tryGetBlockKindDescriptor } from '../../schema/block-kind-descriptor';
import { holdsSlidePicture } from '../../schema/slide-picture';
import { getContentRange } from '../../core/inline';
import { createImagePasteArm, type ImageAnswer } from '../paste-image-arm';
import type { ImportOutcome, ImportTicket } from '../../schema/plugin-unit';
import { wrapCopy } from '../../schema/inline-construct-policy';
import type { PluginAsking } from '../../schema/plugin-asking';
import {
	takesAsChildren,
	wholeRewritten,
	type PastedClip,
	type RewrittenClip
} from '../../tree-operations/paste/paste-rewrites';

export interface RootPasteDeps {
	/** A getter, never a value: the root binds after construction. */
	get editorEl(): HTMLElement | undefined;
	selection: Pick<SelectionState, 'ownsRange' | 'gapCaret' | 'widget' | 'widgetRange'>;
	/** The editor's live selection, where a menu's paste reads the block's caret at the press. */
	liveSelection(): EditorSelection | null;
	/** Runs `run` with its landings putting down no caret (`CaretLanding.still`). */
	keepCaret<T>(run: () => Promise<T>): Promise<T>;
	/** Hears what each write from here on changed. */
	followWrites: FollowWrites;
	/** What the paste reads and commits through; its controller is the editor's own. */
	context: PasteContext;
	/** The range the editor holds now, and the paste over its ends read back (`CrossBlockHandlers`). */
	holdRange(): HeldRange | null;
	pasteOverRange(clip: RewrittenClip, ends: HeldEnds): Promise<boolean>;
	/** Makes an empty top-level paragraph at `boundary`. */
	insertParagraph(boundary: number, text: string): Promise<boolean>;
	getBlockComponent(path: number[]): BlockComponent | null;
	getBlockElByPath: BlockElLookup;
	/** Whether the paste event arriving now came of the plain-paste chord. */
	plainPaste(): boolean;
	onPasteImage: () => PasteImageHook | undefined;
	events: EditorEvents;
	/** Whether `node` is in the host's header, whose fields keep their own clipboard. */
	isHostChrome(node: Node | null): boolean;
	stamps: Pick<DocumentStamps, 'current'>;
	asking: Pick<PluginAsking, 'awaiting'>;
	/** Each import waiting on the host, with where it lands as a child now; a reactive map, so a
	 *  box's drawing follows it (`importsIn`). */
	imports: Map<ImportTicket, () => GapCaretPosition | null>;
}

/** A paste aimed at the place the editor held when it was made; true once it was taken: bytes
 *  moved into the document, or a shown source drafted them. */
export type AimedPaste = ((clip: PastedClip) => Promise<boolean>) & Joins;

/** A paste aimed at the place the editor held when it was made, for a clipboard read; true as an
 *  `AimedPaste` is. */
export type ReadPaste = (clip: ClipboardRead) => Promise<boolean>;

/** Whether the place a paste is aimed at takes `apart` (several blocks) as blocks of its own, read
 *  as it lands; and where among a box's children it lands now, from the boxes alone, or null. */
type Joins = { blocks?(apart: string): boolean; at?(): GapCaretPosition | null; ask?(): void };

export interface RootPaste {
	/** `root` is the element the installing effect captured, not a live binding. */
	onPasteEvent(event: ClipboardEvent, root: HTMLElement): void;
	/** Pastes `clip` at the editor's caret or range; `below` makes it a block of its own (see
	 *  `onEmptyParagraph`). True as an `AimedPaste` is. */
	paste(clip: PastedClip, options?: { below?: boolean }): Promise<boolean>;
	/** A paste aimed now for a clipboard read that arrives later (a menu's), taken as a paste
	 *  event's read, its pictures through the host's import; null with nowhere to aim. */
	aim(): ReadPaste | null;
	/** Lands a drop's data at the caret a click at the drop point placed, its images through the
	 *  host's import as a paste's; true once it was taken. */
	dropAt(clip: ClipboardRead): Promise<boolean>;
	/** Whether the host imports pasted and dropped images (`onPasteImage`). */
	canImportImages(): boolean;
	/** `Editor.importImages` at slot `slot` of the container at `path` (null: gone). */
	importImages(files: readonly File[], path: readonly number[] | null, slot: number): ImportTicket;
	/** The imports waiting to land as children of the box at `path`, oldest first; a tracked read. */
	importsIn(path: readonly number[]): ImportTicket[];
	/** Whether a drop on `target` is the editor's to land as a paste, as a paste event there is. */
	takesDropAt(target: EventTarget | null, root: HTMLElement): boolean;
}

/** An aimed paste past the whole-paste rewrites, which have read its clip. */
type ReadyPaste = ((clip: RewrittenClip) => Promise<boolean>) & Joins;

/** A paste that lands only while the document it was made for is in place. */
type Live = (land: ReadyPaste) => ReadyPaste;

/** Where a paste goes, before the block is asked anything. */
type Holder =
	| { at: 'range' }
	| { at: 'gap' }
	| BlockHolder
	| { at: 'whole'; path: number[] }
	| { at: 'named'; gap: GapCaretPosition; still: boolean };

type BlockHolder = { at: 'block'; path: number[]; block: BlockComponent };

const EDITING_HOST = '[contenteditable]:not([contenteditable="false"])';

export function createRootPaste(deps: RootPasteDeps): RootPaste {
	const { context: ctx } = deps;
	const imageArm = createImagePasteArm(deps);
	// How many pastes that waited are landing now: their writes are no act of the person.
	let lateLandings = 0;

	/** The block whose text `el` sits in, or the block `el` stands in for whole. */
	function blockAt(el: Element | null): Extract<Holder, { path: number[] }> | null {
		const inRoot = el !== null && !!deps.editorEl?.contains(el);
		const path =
			deps.selection.widget?.paragraphPath ?? (inRoot ? findSurfacePathForElement(el) : null);
		const block = path && deps.getBlockComponent(path);
		if (!path || !block) return null;
		if (block.preparePaste) return { at: 'block', path, block };
		return isWholeBlockInputProxy(el) ? { at: 'whole', path } : null;
	}

	/** Whether the block at `el` is a paragraph with no text: an empty line, item or to-do, which a
	 *  block of its own takes the place of. */
	function onEmptyParagraph(el: Element | null): boolean {
		const block = blockAt(el);
		return !!block && blankParagraphAt(block.path);
	}

	function blankParagraphAt(path: readonly number[]): boolean {
		const node = blockNodeAt(ctx.getDoc(), path);
		return node?.kind === 'paragraph' && isBlankText(node.raw);
	}

	/** The place the editor holds: its range, its gap caret, else the block at `el`, the focused
	 *  element or a paste event's target. */
	function holderAt(el: Element | null): Holder | null {
		if (deps.selection.ownsRange) return { at: 'range' };
		return deps.selection.gapCaret ? { at: 'gap' } : blockAt(el);
	}

	/** Whether `target` keeps the browser's own paste and drop: outside the root, a text field, the
	 *  host's header. */
	function leftAlone(target: Element, root: HTMLElement): boolean {
		if (!root.contains(target) || deps.isHostChrome(target)) return true;
		return isFormField(target);
	}

	/** Whether an editable `host` is one the editor focuses in place of text: a gap caret's, or a
	 *  block's held whole. */
	const standsIn = (host: Element) =>
		!!host.closest('[data-gap-caret]') || isWholeBlockInputProxy(host);

	/** The place a paste event is for, or null where the event is not the editor's to take. */
	function holderFor(event: ClipboardEvent, root: HTMLElement): Holder | null {
		const { target } = event;
		if (event.defaultPrevented) return null;
		if (target === null || target === root.ownerDocument.body)
			return claimsBodyChord(root) ? holderAt(null) : null;
		if (!(target instanceof Element) || leftAlone(target, root)) return null;
		const host = target.closest(EDITING_HOST);
		if (!host) return holderAt(null);
		const holder = holderAt(target);
		if (standsIn(host)) return holder;
		// Any other editable element is the editor's own only as a block's text: a plugin's own
		// field, and a block with no answer, keep the browser's paste.
		if (holder?.at !== 'block') return holder?.at === 'range' ? holder : null;
		return deps.getBlockElByPath(holder.path)?.contains(target) ? holder : null;
	}

	/** Runs a paste through its landing, refusing writes the whole way where it asks plugins. */
	function asked(gesture: () => Promise<boolean>): Promise<boolean> {
		const listed = ctx.activePlugins.contributions;
		const asks = !!listed && (listed.pasteRewrites.length > 0 || listed.blockRewrites.length > 0);
		return asks ? deps.asking.awaiting(gesture) : gesture();
	}

	/** The clip as the whole-paste rewrites leave it, read before anything reads where it lands. */
	const rewritten = (clip: PastedClip) =>
		wholeRewritten(
			wrapCopy()?.paste(clip, ctx.reading) ?? clip,
			ctx.activePlugins,
			ctx.reading.grammar
		);

	/** The clip as it lands at `holder`: text pasted into a literal body is code, which no whole-paste
	 *  rewrite reads; the core asks the rest only where the paste lands as blocks. */
	function rewrittenAt(holder: Holder, clip: PastedClip): RewrittenClip {
		return holder.at === 'block' && literalAt(holder.path)
			? { ...clip, asksRewrites: clip.asksRewrites && 'blocks' }
			: rewritten(clip);
	}

	/** Whether the text block at `path` holds a literal body: a code body, a shown source. */
	function literalAt(path: number[]): boolean {
		const doc = ctx.getDoc();
		const node = blockNodeAt(doc, path);
		const parent = path.length > 1 ? blockNodeAt(doc, path.slice(0, -1)) : null;
		return !!node && holdsLiteralBody(blockFacts, node.kind, parent?.kind);
	}

	/** `holder` read into a paste, or null where the editor takes no write; the whole-paste
	 *  rewrites read the clip before the paste lands. */
	function aimAt(holder: Holder, now: boolean, late = !now): AimedPaste | null {
		const land = readyPasteFor(holder, now, late);
		const aimed = (clip: PastedClip) => asked(() => land!(rewrittenAt(holder, clip)));
		return land && Object.assign(aimed, { blocks: land.blocks, at: land.at, ask: land.ask });
	}

	/** `holder` read into a paste past the rewrites, its place held as bytes until the clipboard
	 *  arrives; a paste event's block is asked where `now`, a menu's once its clipboard has text. */
	function readyPasteFor(holder: Holder, now: boolean, late: boolean): ReadyPaste | null {
		if (!ctx.controller.admitsGesture(null)) return null;
		const madeFor = deps.stamps.current();
		// A person who acted while the paste waited, or a caller who named the place, keeps the caret
		// and focus. The watch ends before the landing writes, so it never records the paste's own.
		const live: Live = (land) => {
			const person = watchPerson();
			return async (clip) => {
				const lands = !!clip.text && madeFor.live;
				const acted = lands && ((holder.at === 'named' && holder.still) || person.acted());
				person.end();
				if (!lands) return false;
				lateLandings += +late;
				try {
					return (await (acted ? keepingCaret(() => land(clip)) : land(clip))) && madeFor.live;
				} finally {
					lateLandings -= +late;
				}
			};
		};
		if (holder.at === 'block') return now ? askedNow(holder, live) : askedLate(holder, live);
		if (holder.at === 'range') {
			const held = deps.holdRange();
			const ready = heldLanding(held, live, async (read, clip) => {
				const ends = read();
				return !!ends && (await deps.pasteOverRange(clip, ends));
			});
			return ready && Object.assign(ready, { at: () => linePlaceOf(held!.now()) });
		}
		// A gap caret, the boundary under a block focused whole, one a caller named: places that take
		// blocks.
		const whole = holder.at === 'whole' && holder.path;
		const gap =
			holder.at === 'named'
				? holder.gap
				: whole
					? { parentPath: whole.slice(0, -1), index: whole[whole.length - 1] + 1 }
					: deps.selection.gapCaret!;
		const held = holdBoundary(ctx.bytes, gap);
		const ready = heldLanding(held, live, (read, clip) => atGap(read(), clip, !!whole));
		return ready && Object.assign(ready, { blocks: () => true, at: () => held!.now() });
	}

	/** What the person does between a paste's gesture and its landing: they acted once an edit
	 *  that is not a host's write lands, focus leaves the editor, or the selection moves. */
	function watchPerson() {
		let edited = false;
		let wrote = false;
		const off = deps.events.on('edit', (e) => {
			edited ||= !byHost(e) && !lateLandings;
			wrote = true;
		});
		const held = ctx.bytes.hold();
		const was = selectionBytes();
		// A host's button holding focus at the gesture (its insertMarkdown) is no act of the person.
		const outside = focusedElsewhere();
		return {
			acted(): boolean {
				if (edited || (!outside && focusedElsewhere())) return true;
				const now = selectionBytes();
				// A selection gone after a write (one clearing a gap caret) is the editor's doing; gone with
				// none, the person left it.
				if (!now) return !!was && !wrote;
				if (!was || was.gap !== now.gap) return true;
				const mapped = was.at.map((at) => held.now({ from: at, to: at })?.from ?? -1);
				if (now.gap) return mapped[0] !== now.at[0];
				// A caret that moved inside its block across a hidden edge (a source folding) is where
				// it was; typing there is an edit.
				const measured = ctx.bytes.measured();
				const block = (at: number) => pointAtByte(measured, at)?.path.join();
				return mapped.some((at, i) => block(at) !== block(now.at[i]));
			},
			end() {
				off();
				held.end();
			}
		};
	}

	/** Whether focus sits on an element outside the editor; a closed menu leaves it on the body. */
	function focusedElsewhere(): boolean {
		const el = document.activeElement;
		return !!el && el !== el.ownerDocument.body && !deps.editorEl?.contains(el);
	}

	/** The person's selection as bytes: a gap caret's boundary, or a selection's two ends. */
	function selectionBytes(): { gap: boolean; at: number[] } | null {
		const measured = ctx.bytes.measured();
		const gap = deps.selection.gapCaret;
		if (gap) return { gap: true, at: [byteOfGap(measured, gap) ?? -1] };
		const live = deps.liveSelection();
		const layout = ctx.bytes.layout();
		const at = live && [live.anchor, live.focus].map((end) => layout.byteOf(end.path, end.offset));
		return at && !at.includes(null) ? { gap: false, at: at as number[] } : null;
	}

	/** `land` writing no caret of its own; the person's selection is put back past the bytes it
	 *  wrote, in front of a paste that landed at it, unless focus left the editor. */
	async function keepingCaret(land: () => Promise<boolean>): Promise<boolean> {
		const kept = focusedElsewhere() ? null : selectionBytes();
		if (!kept) return deps.keepCaret(land);
		const unfollow = deps.followWrites((read) => {
			kept.at = kept.at.map((at) => mapPos(at, read().changes, -1));
		});
		const landed = await deps.keepCaret(land).finally(unfollow);
		if (!landed) return false;
		const measured = ctx.bytes.measured();
		if (kept.gap) {
			const gapCaret = gapAtByte(measured, kept.at[0]);
			if (gapCaret) await ctx.caretLanding.restore({ gapCaret });
			return landed;
		}
		const [anchor, focus] = kept.at.map((at) => pointAtByte(measured, at));
		if (anchor && focus) await ctx.caretLanding.restore({ anchor, focus });
		return landed;
	}

	/** A paste that lands at `held`, which `land` reads back from its bytes right before it writes,
	 *  letting go of it on every exit; `settle` runs once the paste settled, landed or not. */
	function heldLanding<T>(
		held: HeldPlace<T> | null,
		live: Live,
		land: (read: () => T | null, clip: RewrittenClip) => Promise<boolean>,
		settle?: () => void
	): ReadyPaste | null {
		if (!held) return (settle?.(), null);
		const read = () => {
			const place = held.now();
			// Let go before the landing writes, so the paste's own write is never recorded.
			held.release();
			return place;
		};
		const ready = live((clip) => land(read, clip));
		return (clip) =>
			ready(clip).finally(() => {
				held.release();
				settle?.();
			});
	}

	/** The block asked where at once, the bytes its answer names held; the block keeps the caret
	 *  memory's records until the paste lets them go. */
	function askedNow({ path, block }: BlockHolder, live: Live): ReadyPaste | null {
		// Read before the block answers, which ends a selected picture.
		const slide = !!deps.selection.widget && onSlidePicture(path);
		const answer = block.preparePaste?.() ?? null;
		// A block that refuses the paste still answers it, so an imported picture is reported.
		if (!answer) return async () => false;
		const finish = () => answer.finish?.(true);
		// A shown source takes the text as its own draft, which no byte of the document holds.
		if (answer.draft) {
			const drafted = live((clip) => intoBlock(path, answer, clip, null));
			return (clip) => drafted(clip).finally(finish);
		}
		const span = { path, start: answer.start, end: answer.end };
		const held = heldSpan(ctx, span, answer.caretBefore ?? answer.start);
		const land = (read: () => HeldEnds | null, clip: RewrittenClip) =>
			intoBlock(path, answer, clip, read);
		const ready = heldLanding(held, live, land, () => {
			finish();
			if (slide) reselect(path);
		});
		// An empty line, or a box that takes them as children, takes blocks of its own, read where the
		// place stands as the paste lands.
		const blocks = (apart: string) => {
			const ends = held?.now();
			return blankParagraphAt(ends?.anchor.path ?? path) || !!(ends && childOfPaste(ends, apart));
		};
		return ready && Object.assign(ready, { blocks, at: () => boxPlaceOf(held!.now()) });
	}

	/** Selects the slide's picture a paste was made on again, where the caret still stands beside it:
	 *  a paste that landed took the caret along. */
	function reselect(path: number[]): void {
		const live = !deps.selection.widget && !focusedElsewhere() && deps.liveSelection();
		if (live && pathsEqual(live.focus.path, path) && onSlidePicture(path))
			deps.getBlockComponent(path)?.enterEdgeWidget?.('end');
	}

	/** The block's caret held now, the block asked once the clipboard has text, or by `ask` before
	 *  a wait of the paste's own. */
	function askedLate({ path, block }: BlockHolder, live: Live): ReadyPaste | null {
		const span = caretIn(path);
		const held = span && heldSpan(ctx, { path, ...span });
		// Boxed, so a block that refused (null) is asked no second time.
		let asked: { answer: PreparedPaste | null } | undefined;
		const ask = () => (asked ??= { answer: block.preparePaste?.() ?? null }).answer;
		// The block's records go once the paste settled, landed or not, wherever it was asked.
		const finish = () => asked?.answer?.finish?.(true);
		const land = (read: (() => HeldEnds | null) | null, clip: RewrittenClip) =>
			intoBlock(path, ask(), clip, read, span ?? undefined);
		if (held) {
			const ready = heldLanding(held, live, land, finish);
			return ready && Object.assign(ready, { ask });
		}
		// A shown source's caret counts its own text, which no byte of the document holds.
		const drafted = live((clip) => land(null, clip));
		return Object.assign((clip: RewrittenClip) => drafted(clip).finally(finish), { ask });
	}

	/** The raw offsets the editor's selection holds in the text block at `path`, a selected widget
	 *  whole; null where it stands elsewhere. */
	function caretIn(path: number[]): { start: number; end: number } | null {
		const widget = deps.selection.widgetRange();
		if (widget) return pathsEqual(widget.path, path) ? widget : null;
		const live = deps.liveSelection();
		if (!live || !pathsEqual(live.anchor.path, path) || !pathsEqual(live.focus.path, path))
			return null;
		const [start, end] = [live.anchor.offset, live.focus.offset].sort((x, y) => x - y);
		return { start, end };
	}

	/** The boundary a paste at `ends` lands `text` at as a child of the box its block sits in, where
	 *  that box takes it; null where the paste lands in the line. */
	function childOfPaste(ends: HeldEnds, text: string): GapCaretPosition | null {
		const caret = caretBesideChildren(ends);
		return caret && childGap(caret.path, caret.offset, text);
	}

	/** The caret a box reads its children's place from: the one at `ends`, or a selected slide's end.
	 *  Null where the paste lands in its line: over any other selection, or in a literal body. */
	function caretBesideChildren({ anchor, focus }: HeldEnds): SelectionPoint | null {
		if (!pathsEqual(anchor.path, focus.path) || literalAt(anchor.path)) return null;
		return anchor.offset === focus.offset || onSlidePicture(focus.path) ? focus : null;
	}

	/** Whether the block at `path` is a slide that is only its picture. */
	function onSlidePicture(path: readonly number[]): boolean {
		const nodeAt = (at: readonly number[]) => blockNodeAt(ctx.getDoc(), at);
		return holdsSlidePicture(nodeAt(path.slice(0, -1)), nodeAt(path), ctx.reading);
	}

	/** Where `text` lands as a child of the nearest box around `path` that takes it, or null. */
	function childGap(
		path: readonly number[],
		offset: number | null,
		text: string
	): GapCaretPosition | null {
		const box = boxAround(path, offset);
		return box && takesAsChildren(box.kind, text, ctx.activePlugins, ctx.reading.grammar)
			? box.gap
			: null;
	}

	/** The nearest box around `path` whose type takes children, and where a block lands among them:
	 *  a paste (`offset` set) only in its own box, before its child from that child's start. */
	function boxAround(path: readonly number[], offset: number | null) {
		const doc = ctx.getDoc();
		for (let depth = path.length - 1; depth > 0; depth--) {
			const box = path.slice(0, depth);
			const kind = blockNodeAt(doc, box)?.kind;
			if (!kind || !tryGetBlockKindDescriptor(kind)?.takesChildren) continue;
			if (offset !== null && depth < path.length - 1) return null;
			const first = slotGap(doc, box, 0)!;
			const child = blockNodeAt(doc, path.slice(0, depth + 1))!;
			if (path[depth] < first.index) return { kind, gap: first };
			const before = offset !== null && offset <= getContentRange(child).start;
			return { kind, gap: { parentPath: box, index: path[depth] + (before ? 0 : 1) } };
		}
		return null;
	}

	/** Where a paste into the block at `ends` lands among a box's children, from the boxes alone. */
	function boxPlaceOf(ends: HeldEnds | null): GapCaretPosition | null {
		const caret = ends && caretBesideChildren(ends);
		return caret ? (boxAround(caret.path, caret.offset)?.gap ?? null) : linePlaceOf(ends);
	}

	/** The same for a paste that lands in a line: the child its start sits in, none in a title row's. */
	function linePlaceOf(ends: HeldEnds | null): GapCaretPosition | null {
		if (!ends || titleRowOwner(ctx.getDoc(), ends.start.path)) return null;
		return boxAround(ends.start.path, 0)?.gap ?? null;
	}

	/** A paste at the boundary `gap`, under the block before it where the paste was made on that
	 *  block focused whole. Undo puts the caret back on that block, the nearest place one stands. */
	async function atGap(
		gap: GapCaretPosition | null,
		clip: RewrittenClip,
		whole: boolean
	): Promise<boolean> {
		if (!gap) return false;
		const beside = [...gap.parentPath, Math.max(0, gap.index - 1)];
		const place =
			whole && gap.index > 0
				? () => placeAfterBlock(ctx.bytes, beside)
				: () => placeOfGap(ctx.bytes, gap);
		return atPlace({ named: [beside, [...gap.parentPath, gap.index]], place }, beside)(clip);
	}

	/** A paste at a place between blocks, whose undo puts the caret back on the block at `beside`.
	 *  It lands in blocks of its own, so no block's step spends it. */
	function atPlace(aim: PasteAim, beside: number[]): ReadyPaste {
		const undo = { path: docPathFrom(beside), offset: 0 };
		return (clip) => pasteThroughCore(ctx, aim, clip, undo, null);
	}

	/** The paste into a paragraph opened under top-level block `top`, both one undo entry: the
	 *  clipboard lands there as on any empty line, so a list beside a list of its type joins it. */
	async function below(top: number, clip: RewrittenClip): Promise<boolean> {
		const madeFor = deps.stamps.current();
		const opened = docPathFrom([top + 1]);
		let landed = false;
		await ctx.controller.undoStep({ path: docPathFrom([top]), offset: 0 }, async () => {
			if (!(await deps.insertParagraph(top + 1, '')) || !madeFor.live) return;
			const at = { path: opened, start: 0, end: 0 };
			// An empty paragraph has no hidden edge for a step to move the text across.
			landed = await pasteInBlock(ctx, at, clip, { path: opened, offset: 0 }, null);
		});
		return landed && madeFor.live;
	}

	/** The paste over the place `read` gives back, once the block's view is ready for the write. A
	 *  shown source takes the text as its draft instead. */
	async function intoBlock(
		path: number[],
		answer: PreparedPaste | null,
		clip: RewrittenClip,
		read: (() => HeldEnds | null) | null,
		pressed: { start: number; end: number } = answer ?? { start: 0, end: 0 }
	): Promise<boolean> {
		if (!answer) return false;
		try {
			await answer.settled;
			// A draft takes the text as written; the document changes when its source hides.
			if (answer.draft) return (answer.draft(clip.shown ?? clip.text), true);
			const ends = read?.();
			if (!ends) return false;
			const child = !clip.plain && childOfPaste(ends, clip.text);
			if (child) return await atGap(child, clip, false);
			const at = { path: ends.anchor.path, start: ends.anchor.offset, end: ends.focus.offset };
			const undo = { path: docPathFrom(ends.start.path), offset: ends.start.offset };
			ctx.controller.flushDebouncedCheckpoint();
			// With nothing written over the place, the block's own answer stands, its side of a hidden
			// edge and its records included; else the place is the bytes read back.
			if (!pathsEqual(at.path, path) || at.start !== pressed.start || at.end !== pressed.end)
				return await pasteInBlock(ctx, at, clip, undo, null);
			const own = { path, start: answer.start, end: answer.end };
			const before = { path: docPathFrom(path), offset: answer.caretBefore ?? answer.start };
			return await pasteInBlock(ctx, own, clip, before, answer.spend ?? null);
		} finally {
			ctx.controller.flushDebouncedCheckpoint();
		}
	}

	/** A clipboard the editor wrote pastes its text; any other's images go to the host's import, whose
	 *  Markdown lands where the paste was aimed as the host's own insert, which no rewrite reads. */
	const imagesIn = (clip: ClipboardRead) =>
		isEditorCopy(clip) ? [] : imageArm.filesOf(clip.files);

	async function pasteRead(aimed: AimedPaste, clip: ClipboardRead): Promise<boolean> {
		const images = imagesIn(clip);
		if (!images.length) return aimed(clip);
		// The block is asked before the import waits, as a paste event's is, so the picture lands
		// where the paste was made even if the caret moves in the block meanwhile.
		aimed.ask?.();
		return (await imported(aimed, images).settled).landed.length > 0;
	}

	/** `images` through the host's import, landed where `aimed` stands: the one place an import
	 *  starts, so the box it lands in lists its ticket until it settles. `files` are the outcome's. */
	function imported(aimed: AimedPaste, images: File[], files: readonly File[] = images) {
		const at = () => aimed.at?.() ?? null;
		const ticket: ImportTicket = {
			files: images,
			slot() {
				const gap = at();
				return gap && slotOfGap(ctx.getDoc(), gap);
			},
			settled: imageArm
				.run(images)
				.then(async (answers) => outcomeOf(files, images, answers, await landed(aimed, answers)))
				.finally(() => deps.imports.delete(ticket))
		};
		deps.imports.set(ticket, at);
		return ticket;
	}

	/** The host's `answers` landed where `aimed` stands; whether they did. */
	async function landed(aimed: AimedPaste, answers: ImageAnswer[]): Promise<boolean> {
		const parts = answers
			.filter((answer) => typeof answer === 'string')
			.map(trimTrailingLineEnding);
		// Several pictures are a block each where the place takes blocks, one insertion in text. A
		// snippet's last line ending ends it, as insertMarkdown reads one.
		const apart = parts.join('\n\n');
		const joined = aimed.blocks?.(apart) ? apart : parts.join('');
		const answered = scriptedClip(trimTrailingLineEnding(joined), false);
		const took = await aimed(answered);
		if (!took && answered.text)
			// The asset is imported and nothing shows it, which only the host can clean up.
			emitClipboardError(deps.events, {
				error: new Error('an imported image had nowhere to land; nothing inserted')
			});
		return took;
	}

	return {
		onPasteEvent(event, root) {
			const holder = holderFor(event, root);
			if (!holder) return;
			// Before anything waits: the browser's own paste would write DOM the document never sees.
			event.preventDefault();
			const clip = readPasteEvent(event, deps.plainPaste());
			const aimed = aimAt(holder, true, imagesIn(clip).length > 0);
			if (aimed) void pasteRead(aimed, clip);
		},
		paste(clip, options) {
			const active = document.activeElement;
			const holder = holderAt(active);
			// A place that lands blocks already takes a block of its own as it stands.
			const here = holder?.at === 'gap' || holder?.at === 'whole' || onEmptyParagraph(active);
			if (!options?.below || here)
				return (holder && aimAt(holder, true)?.(clip)) ?? Promise.resolve(false);
			const block = blockAt(active);
			if (block?.at !== 'block' || !clip.text || !ctx.controller.admitsGesture(null))
				return Promise.resolve(false);
			return asked(async () => {
				const taken = rewritten(clip);
				if (!taken.text) return false;
				// Inside a box that takes it, the block of its own is a child after the caret's.
				const gap = childGap(block.path, null, taken.text);
				if (!gap) return below(block.path[0], taken);
				return (
					(await readyPasteFor({ at: 'named', gap, still: false }, true, false)?.(taken)) ?? false
				);
			});
		},
		aim() {
			const holder = holderAt(document.activeElement);
			const aimed = holder && aimAt(holder, false);
			return aimed && ((clip) => pasteRead(aimed, clip));
		},
		dropAt(clip) {
			const holder = holderAt(document.activeElement);
			const aimed = holder && aimAt(holder, true, imagesIn(clip).length > 0);
			return aimed ? pasteRead(aimed, clip) : Promise.resolve(false);
		},
		canImportImages: () => !!deps.onPasteImage(),
		importImages(files, path, slot) {
			const gap = path && slotGap(ctx.getDoc(), path, slot);
			const images = imageArm.filesOf(files);
			const aimed = gap && images.length && aimAt({ at: 'named', gap, still: true }, true, true);
			if (aimed) return imported(aimed, images, files);
			const settled = Promise.resolve(outcomeOf(files, [], [], false));
			return { files: [], slot: () => null, settled };
		},
		importsIn(path) {
			const here = [...deps.imports].filter(([, at]) => pathsEqual(at()?.parentPath ?? [], path));
			return here.map(([ticket]) => ticket);
		},
		takesDropAt(target, root) {
			if (!(target instanceof Element) || leftAlone(target, root)) return false;
			const host = target.closest(EDITING_HOST);
			if (!host || standsIn(host)) return true;
			// As for a paste: an editable a plugin keeps for itself keeps the browser's drop.
			const path = findSurfacePathForElement(target);
			return !!path && !!deps.getBlockElByPath(path)?.contains(target);
		}
	};
}

/** Each of `files` sorted by where it went: `images` were handed over and answered `answers`, which
 *  `landed` or not; a file an `error` was emitted for failed, any other that didn't land declined. */
function outcomeOf(
	files: readonly File[],
	images: readonly File[],
	answers: readonly ImageAnswer[],
	landed: boolean
): ImportOutcome {
	const outcome = { landed: [] as File[], declined: [] as File[], failed: [] as File[] };
	for (const file of files) {
		const answer = answers[images.indexOf(file)] ?? null;
		const to = answer === null ? 'declined' : answer && landed ? 'landed' : 'failed';
		outcome[to].push(file);
	}
	return outcome;
}
