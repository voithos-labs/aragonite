/**
 * What an open link card can read and write: the construct looked up again from its target after
 * every edit, the bytes the write path would produce, and the measurement that positions it. Kept
 * out of the component so the card stays a rendering shell.
 */

import { untrack } from 'svelte';
import { rendered } from '../../rendered';
import type { Document } from '../../core/nodes';
import type { InlineNode } from '../../core/nodes';
import type { DocumentView, NodeView } from '../../core/node-views';
import { wireOverlayRemeasure } from '../overlays/remeasure';
import { blockBoxElAt } from '../../caret/block-el-lookup';
import type { TextMoves } from '../overlays/text-moves';
import type { InlineRangeCommit } from '../../editor-actions/inline-range-commit';
import type { EditorEvents } from '../../editor-events';
import { isBlockNode, nodeAt } from '../../tree-operations/node-primitives';
import { linkConstructAt, type LinkTarget } from '../blocks/text/link-at-point';
import {
	buildLinkEditBytes,
	buildLinkRetitleBytes,
	buildLinkUnwrapBytes,
	buildLinkWrapBytes,
	linkFieldsFromInline,
	linkTextShown,
	visibleText,
	type LinkFields
} from '../../core/inline/link-source-bytes';
import type { CreateLinkTarget } from './link-card-state.svelte';
import type { Reading } from '../../schema/reading';

// ── Public API ──────────────────────────────────────────────────────────────

export interface LinkCardCommitterDeps {
	getDoc: () => Document;
	getEditorEl: () => HTMLElement | null;
	/** The open card's target, read live: the position re-measures against whatever it names. */
	getTarget: () => LinkTarget | null;
	/** The create gesture's range, what the card sits under when no construct exists yet. */
	getCreateTarget: () => CreateLinkTarget | null;
	/** The editor's inline range write, which every card edit goes through. */
	inlineRange: InlineRangeCommit;
	events: EditorEvents;
	/** Measures the rectangles of a raw range in a mounted block, which is what positions it. */
	measureRange: (path: number[], start: number, end: number) => DOMRect[];
	reading: Reading;
	/** Where text moved by a theme or font change is reported, so the card follows its link. */
	textMoves: TextMoves;
}

export interface ResolvedLinkTarget {
	block: NodeView;
	link: InlineNode;
	/** The destination as the author wrote it, decoded: what the card's field shows. */
	url: string;
	/** The text the link shows, which the card's text field holds. */
	text: string;
	/** False where the text holds formatting or code, whose markers the field would break. */
	textEditable: boolean;
}

export interface LinkCardCommitter {
	/** The construct the target names, re-read from the live tree; null once an edit removes it. */
	resolve(target: LinkTarget): ResolvedLinkTarget | null;
	/** The bytes a url commit would write, or null if the write path would refuse; the card
	 *  compares against these rather than deciding the bytes itself. */
	buildBytes(target: LinkTarget, url: string): string | null;
	/** Writes a new destination and text as one undo step; an unchanged pair writes nothing. */
	commit(target: LinkTarget, url: string, text: string): void;
	/** The text a create range shows, which the card's text field starts from. */
	createText(target: CreateLinkTarget): string;
	/** Write a link showing `text` to `url` over the create range: the create gesture's one write. */
	commitCreate(target: CreateLinkTarget, url: string, text: string): void;
	removeLink(target: LinkTarget): void;
	/** Position `getCard()` under the link and keep it there across edits and scrolls. */
	syncCardToLink(getCard: () => HTMLElement | null): () => void;
}

export function createLinkCardCommitter(deps: LinkCardCommitterDeps): LinkCardCommitter {
	const { inlineRange } = deps;

	function resolve(target: LinkTarget): ResolvedLinkTarget | null {
		const block = nodeAt(deps.getDoc() as DocumentView, target.path);
		if (block === null || !isBlockNode(block)) return null;
		const link = linkConstructAt(block, target.sourceStart, deps.reading);
		if (link === null) return null;
		const { text, editable } = linkTextShown(link, block.raw, deps.reading);
		return { block, link, url: link.url ?? '', text, textEditable: editable };
	}

	function editBytes(target: LinkTarget, url: string): { bytes: string; link: InlineNode } | null {
		const resolved = resolve(target);
		if (!resolved) return null;
		const { block, link } = resolved;
		const current = linkFieldsFromInline(link, block.raw);
		// A reference form cannot take a new url without editing its definition elsewhere, so a
		// changed url writes the inline form; the title comes along either way.
		const fields: LinkFields =
			url === current.url
				? current
				: {
						text: current.text,
						url,
						...(current.title !== undefined ? { title: current.title } : {})
					};
		const bytes = buildLinkEditBytes(link, block.raw, fields, deps.reading);
		return bytes === null ? null : { bytes, link };
	}

	function buildBytes(target: LinkTarget, url: string): string | null {
		return editBytes(target, url)?.bytes ?? null;
	}

	function commit(target: LinkTarget, url: string, text: string): void {
		const resolved = resolve(target);
		if (!resolved) return;
		const { block, link } = resolved;
		const retitled = resolved.textEditable && text !== resolved.text;
		// An unchanged url just closes the card: a rebuild would respell author bytes the
		// serializer normalizes (`(<a b>)` to `(a%20b)`) and add an undo entry for nothing.
		if (!retitled && url === resolved.url) return;
		const bytes = retitled
			? buildLinkRetitleBytes(link, block.raw, text, url, deps.reading)
			: editBytes(target, url)?.bytes;
		if (bytes) void write(target.path, link.start, link.end, bytes);
	}

	function createBlock(target: CreateLinkTarget) {
		const block = nodeAt(deps.getDoc() as DocumentView, target.path);
		return block !== null && isBlockNode(block) ? block : null;
	}

	function createText(target: CreateLinkTarget): string {
		const raw = createBlock(target)?.raw.slice(target.start, target.end) ?? '';
		return visibleText(raw, deps.reading);
	}

	function commitCreate(target: CreateLinkTarget, url: string, text: string): void {
		const block = createBlock(target);
		if (!block) return;
		const bytes = buildLinkWrapBytes(block.raw, target.start, target.end, url, text, deps.reading);
		if (bytes !== null) void write(target.path, target.start, target.end, bytes);
	}

	function removeLink(target: LinkTarget): void {
		const resolved = resolve(target);
		if (!resolved) return;
		const bytes = buildLinkUnwrapBytes(resolved.link, resolved.block.raw, deps.reading);
		if (bytes === null) return;
		void write(target.path, resolved.link.start, resolved.link.end, bytes);
	}

	// The caret goes to the construct's outer start, which the undo entry records too, so the caret
	// before and after an undo agree.
	async function write(path: number[], start: number, end: number, bytes: string): Promise<void> {
		await inlineRange.commitInlineRange(path, start, end, bytes, start, { landCaret: true });
	}

	/** The raw range the card sits under: the resolved construct, or the create range as it is. */
	function anchoredRange(): { path: number[]; start: number; end: number } | null {
		const target = deps.getTarget();
		if (target) {
			const resolved = resolve(target);
			return resolved
				? { path: target.path, start: resolved.link.start, end: resolved.link.end }
				: null;
		}
		return deps.getCreateTarget();
	}

	function syncCardToLink(getCard: () => HTMLElement | null): () => void {
		const cardEl = getCard();
		const editorEl = deps.getEditorEl();
		if (!cardEl || !editorEl) return () => {};

		// Measured through the rects API from raw offsets, so the position survives the DOM
		// rebuild every commit does: there is no element reference here to go stale.
		const measure = () => {
			const range = anchoredRange();
			if (!range) return;
			const rect = deps.measureRange(range.path, range.start, range.end)[0];
			if (!rect) return;
			const editorRect = editorEl.getBoundingClientRect();
			const style = getComputedStyle(editorEl);
			const borderTop = parseFloat(style.borderTopWidth) || 0;
			const borderLeft = parseFloat(style.borderLeftWidth) || 0;
			cardEl.style.top = `${rect.bottom - editorRect.top - borderTop + editorEl.scrollTop}px`;
			cardEl.style.left = `${rect.left - editorRect.left - borderLeft + editorEl.scrollLeft}px`;
		};

		// Placed now, before the URL field takes focus and scrolls to it; untracked, since the `edit`
		// subscription below is the document trigger and the caller's $effect must not re-wire.
		untrack(measure);
		const unwireScroll = wireOverlayRemeasure({
			el: cardEl,
			editorRoot: editorEl,
			blockRef: undefined,
			measure,
			textMoves: deps.textMoves,
			anchor: () => {
				const range = anchoredRange();
				return range && blockBoxElAt(editorEl, range.path);
			}
		});
		// An edit anywhere above the link shifts its y without touching the link itself; an undo
		// announces itself before its tree renders, so every edit is measured a render later.
		let wired = true;
		const unsubscribe = deps.events.on(
			'edit',
			() => void rendered().then(() => wired && measure())
		);
		window.addEventListener('resize', measure);
		return () => {
			wired = false;
			unwireScroll();
			unsubscribe();
			window.removeEventListener('resize', measure);
		};
	}

	return { resolve, buildBytes, commit, createText, commitCreate, removeLink, syncCardToLink };
}
