/**
 * The editor's one paste entry: a paste event anywhere in the root, a menu's Paste, a drop from
 * outside the editor and `insertMarkdown` all end here. It makes the one clipboard read, asks where
 * the paste goes (the range the editor holds, the gap caret, the focused block's own answer, or
 * under a block focused whole) and hands both to the range-edit core. A block only says which of
 * its bytes the paste replaces. A text field inside the root, a block with no answer and an event
 * something else already handled keep the browser's paste.
 */

import { claimsBodyChord } from '../../active-editor';
import type { BlockComponent, PreparedPaste } from '../../block-component';
import {
	isEditorCopy,
	readPasteEvent,
	scriptedClip,
	type ClipboardRead
} from '../../browser/clipboard';
import type { BlockElLookup } from '../../caret/block-el-lookup';
import { docPathFrom } from '../../core/coordinate-spaces';
import { displayLength, isBlankText, trimTrailingLineEnding } from '../../core/lines';
import type { DocumentStamps } from '../../editor-actions/commit/document-stamp';
import { emitClipboardError, type EditorEvents } from '../../editor-events';
import type { PasteImageHook } from '../../host-hooks';
import {
	pasteInBlock,
	pasteThroughCore,
	type PasteContext
} from '../../selection/cross-block/range-paste';
import { findSurfacePathForElement } from '../../selection/path-lookup';
import {
	holdRange,
	placeAfterBlock,
	placeOfGap,
	type HeldRange,
	type PasteAim
} from '../../selection/range-bytes';
import type { SelectionState } from '../../selection/selection-state.svelte';
import { isWholeBlockInputProxy } from '../../selection/whole-block-input';
import type { GapCaretPosition } from '../../selection/gap-caret';
import { blockNodeAt } from '../../tree-operations/node-primitives';
import { blockFacts, holdsLiteralBody } from '../../schema/block-facts';
import { createImagePasteArm } from '../paste-image-arm';
import type { PluginAsking } from '../../schema/plugin-asking';
import {
	wholeRewritten,
	type PastedClip,
	type RewrittenClip
} from '../../tree-operations/paste/paste-rewrites';

export interface RootPasteDeps {
	/** A getter, never a value: the root binds after construction. */
	get editorEl(): HTMLElement | undefined;
	selection: Pick<SelectionState, 'ownsRange' | 'gapCaret' | 'widget'>;
	/** What the paste reads and commits through; its controller is the editor's own. */
	context: PasteContext;
	/** The range the editor holds now, and the paste over it (`CrossBlockHandlers`). */
	holdRange(): HeldRange | null;
	pasteOverRange(clip: RewrittenClip, held: HeldRange): Promise<boolean>;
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
}

/** A paste aimed at the place the editor held when it was made; true once it was taken: bytes
 *  moved into the document, or a shown source drafted them. */
export type AimedPaste = (clip: PastedClip) => Promise<boolean>;

export interface RootPaste {
	/** `root` is the element the installing effect captured, not a live binding. */
	onPasteEvent(event: ClipboardEvent, root: HTMLElement): void;
	/** Pastes `clip` at the editor's caret or range; `below` makes it a block of its own (see
	 *  `onEmptyParagraph`). True as an `AimedPaste` is. */
	paste(clip: PastedClip, options?: { below?: boolean }): Promise<boolean>;
	/** A paste aimed now, for a caller that waits on something first (a menu's clipboard read);
	 *  null with nowhere to aim. */
	aim(): AimedPaste | null;
	/** Lands a drop's data at the caret a click at the drop point placed, its images through the
	 *  host's import as a paste's; true once it was taken. */
	dropAt(clip: ClipboardRead): Promise<boolean>;
	/** Whether the host imports pasted and dropped images (`onPasteImage`). */
	importsImages(): boolean;
	/** Whether a drop on `target` is the editor's to land as a paste, as a paste event there is. */
	takesDropAt(target: EventTarget | null, root: HTMLElement): boolean;
}

/** An aimed paste past the whole-paste rewrites, which have read its clip. */
type ReadyPaste = (clip: RewrittenClip) => Promise<boolean>;

/** A paste that lands only while the document it was made for is in place. */
type Live = (land: ReadyPaste) => ReadyPaste;

/** Where a paste goes, before the block is asked anything. */
type Holder =
	| { at: 'range' }
	| { at: 'gap' }
	| { at: 'block'; path: number[]; block: BlockComponent }
	| { at: 'whole'; path: number[] };

const EDITING_HOST = '[contenteditable]:not([contenteditable="false"])';

export function createRootPaste(deps: RootPasteDeps): RootPaste {
	const { context: ctx } = deps;
	const imageArm = createImagePasteArm(deps);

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
		const node = block && blockNodeAt(ctx.getDoc(), block.path);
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
		return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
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
		wholeRewritten(clip, ctx.activePlugins, ctx.reading.grammar);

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
	function aimAt(holder: Holder, now: boolean): AimedPaste | null {
		const land = readyPasteFor(holder, now);
		return land && ((clip) => asked(() => land(rewrittenAt(holder, clip))));
	}

	/** `holder` read into a paste past the rewrites. A paste event's block is asked `now`, before
	 *  anything waits; a menu's once its clipboard has arrived. */
	function readyPasteFor(holder: Holder, now: boolean): ReadyPaste | null {
		if (!ctx.controller.admitsGesture(null)) return null;
		const madeFor = deps.stamps.current();
		const live: Live = (land) => {
			return async (clip) => !!clip.text && madeFor.live && (await land(clip)) && madeFor.live;
		};
		switch (holder.at) {
			case 'range': {
				// Held now, so an answer that arrives later lands where the paste was made.
				const held = deps.holdRange();
				if (!held) return null;
				return releasing(
					held,
					live((clip) => deps.pasteOverRange(clip, held))
				);
			}
			case 'gap':
				return heldGap(deps.selection.gapCaret!, live);
			case 'whole':
				return heldWhole(holder.path, live);
			case 'block': {
				const { path, block } = holder;
				const ask = () => block.preparePaste?.() ?? null;
				if (!now) return live((clip) => intoBlock(path, block, ask(), clip));
				const answer = ask();
				// Asked, the block holds the caret memory's records until the paste lets them go.
				return async (clip) => {
					const lands = !!clip.text && madeFor.live;
					if (!lands) answer?.finish?.(true);
					return lands && (await intoBlock(path, block, answer, clip)) && madeFor.live;
				};
			}
		}
	}

	/** A paste at a gap caret, its place held by the block before it (after it, at its parent's
	 *  start), so a write while the clipboard is read moves it along. */
	function heldGap(gap: GapCaretPosition, live: Live): ReadyPaste | null {
		const side = gap.index > 0 ? 1 : 0;
		const block = [...gap.parentPath, gap.index - side];
		const held = holdBlock(block, side, () => placeOfGap(ctx.bytes, gap)?.range ?? null);
		const land: ReadyPaste = async (clip) => {
			const path = held?.now()?.anchor.path;
			if (!path) return false;
			const now = { ...gap, parentPath: path.slice(0, -1), index: path[path.length - 1] + side };
			// Undo puts the caret back on the block beside the gap, the nearest place one can stand.
			const beside = [...now.parentPath, Math.max(0, now.index - 1)];
			const named = [beside, [...now.parentPath, now.index]];
			return atPlace({ named, place: () => placeOfGap(ctx.bytes, now) }, beside)(clip);
		};
		return held && releasing(held, live(land));
	}

	/** A paste under a block focused whole, which a write while the clipboard is read moves along. */
	function heldWhole(path: number[], live: Live): ReadyPaste | null {
		const held = holdBlock(path, 1, () => placeAfterBlock(ctx.bytes, path)?.range ?? null);
		const land: ReadyPaste = async (clip) => {
			const now = held?.now()?.anchor.path;
			if (!now) return false;
			return atPlace({ named: [now], place: () => placeAfterBlock(ctx.bytes, now) }, now)(clip);
		};
		return held && releasing(held, live(land));
	}

	/** `place` held by the block at `path`: by its start, or by its end where `end` is 1. */
	function holdBlock(path: number[], end: 0 | 1, place: () => { from: number; to: number } | null) {
		const offset = end ? displayLength(blockNodeAt(ctx.getDoc(), path)?.raw ?? '') : 0;
		const at = { path, offset };
		return holdRange(ctx.bytes, { anchor: at, focus: at, start: at }, place);
	}

	/** `land`, letting go of `held` once it settled, landed or not. */
	function releasing(held: HeldRange, land: ReadyPaste): ReadyPaste {
		return (clip) => land(clip).finally(held.release);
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

	/** The paste over the bytes `answer` names, once the block's view is ready for the write. */
	async function intoBlock(
		path: number[],
		block: BlockComponent,
		answer: PreparedPaste | null,
		clip: RewrittenClip
	): Promise<boolean> {
		if (!answer) return false;
		const { start, end } = answer;
		try {
			await answer.settled;
			// A paste that outlived its block (an unmount while its source hid) has nowhere to land.
			if (deps.getBlockComponent(path) !== block) return false;
			// A draft takes the text as written; the document changes when its source hides.
			if (answer.draft) return (answer.draft(clip.text), true);
			const undo = { path: docPathFrom(path), offset: answer.caretBefore ?? start };
			ctx.controller.flushDebouncedCheckpoint();
			return await pasteInBlock(ctx, { path, start, end }, clip, undo, answer.spend ?? null);
		} finally {
			ctx.controller.flushDebouncedCheckpoint();
			answer.finish?.(true);
		}
	}

	/** A clipboard the editor wrote pastes its text; any other's images go to the host's import, whose
	 *  Markdown lands where the paste was aimed as the host's own insert, which no rewrite reads. */
	async function pasteRead(aimed: AimedPaste, clip: ClipboardRead): Promise<boolean> {
		const images = isEditorCopy(clip) ? [] : imageArm.filesOf(clip.files);
		if (images.length === 0) return aimed(clip);
		// A snippet's last line ending ends it, as insertMarkdown reads one.
		const answered = scriptedClip(trimTrailingLineEnding(await imageArm.run(images)), false);
		const landed = await aimed(answered);
		if (landed || !answered.text) return landed;
		// The asset is imported and nothing shows it, which only the host can clean up.
		emitClipboardError(deps.events, {
			error: new Error('an imported image had nowhere to land; nothing inserted')
		});
		return false;
	}

	return {
		onPasteEvent(event, root) {
			const holder = holderFor(event, root);
			if (!holder) return;
			// Before anything waits: the browser's own paste would write DOM the document never sees.
			event.preventDefault();
			const clip = readPasteEvent(event, deps.plainPaste());
			const aimed = aimAt(holder, true);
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
				return !!taken.text && (await below(block.path[0], taken));
			});
		},
		aim() {
			const holder = holderAt(document.activeElement);
			return holder && aimAt(holder, false);
		},
		dropAt(clip) {
			const holder = holderAt(document.activeElement);
			const aimed = holder && aimAt(holder, true);
			return aimed ? pasteRead(aimed, clip) : Promise.resolve(false);
		},
		importsImages: () => !!deps.onPasteImage(),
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
