/**
 * Drag-to-reorder with the pointer: one capture-phase pointerdown listener on the editor
 * root, a ghost and an insertion line while dragging (no tree change, no reflow), and one
 * move committed on drop. The drop index is resolved against the mounted siblings only;
 * autoscroll brings the others into view.
 */

import type { UserScrollport } from '../windowing/scroll-ancestors';
import type { ReorderAction } from './reorder-action';
import { createPointerDragSession } from '../selection/pointer-session';
import { readBlockPath } from '../selection/path-lookup';
import type { DocumentGetter } from '../editor-keys';
import { isImageOnlyParagraph } from '../core/inline/picture';
import type { InlineReading } from '../core/inline/inline-cache';
import type { NodeView } from '../core/node-views';
import { blockNodeAt } from '../tree-operations/node-primitives';
import { isGridDescriptor, tryGetBlockKindDescriptor } from '../schema/block-kind-descriptor';
import type { HeldRange } from '../selection/range-bytes';

export interface ReorderDragOverlay {
	setGhost(g: { clientX: number; clientY: number; label: string } | null): void;
	/** A line across the gap, or down it where `height` is given (a strip's children sit side by side). */
	setLine(l: { left: number; top: number; width: number; height?: number } | null): void;
}

export interface ReorderDragContext {
	editorRoot: HTMLElement;
	/** What autoscrolls when the drag reaches an edge, per scroll mode: the root, the host's scroll
	 *  container, or the window. Never `editorRoot` directly (`windowing/scroll-ancestors`). */
	getScrollHost: () => UserScrollport | null;
	moveReorderUnit: ReorderAction['moveReorderUnit'];
	overlay: ReorderDragOverlay;
	/** The document and its reading, which name the dragged block on the ghost. */
	getDoc: DocumentGetter;
	reading: InlineReading;
	/** The dragged block held from the press, so a write elsewhere leaves it the one that moves. */
	holdBlock(path: readonly number[]): HeldRange | null;
	/** Aborted on editor unmount, ending a drag whose pointerup would never arrive. */
	lifetimeSignal?: AbortSignal;
}

export function installReorderDrag(ctx: ReorderDragContext): { dispose(): void } {
	const root = ctx.editorRoot;

	function onPointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		const target = e.target as HTMLElement | null;
		if (!target?.closest('.block-drag-handle')) return;
		const dragHost = target.closest('.reorder-host') as HTMLElement | null;
		if (!dragHost) return;
		const session = startSession(ctx, dragHost);
		if (!session) return;
		// Capture phase plus stopPropagation, so the block's own pointerdown never starts a
		// cross-block text selection; preventDefault keeps the handle from taking focus.
		e.preventDefault();
		e.stopPropagation();
		session.begin(e);
	}

	root.addEventListener('pointerdown', onPointerDown, true);

	let disposed = false;
	function dispose(): void {
		if (disposed) return;
		disposed = true;
		root.removeEventListener('pointerdown', onPointerDown, true);
	}
	if (ctx.lifetimeSignal) {
		if (ctx.lifetimeSignal.aborted) {
			dispose();
			return { dispose };
		}
		ctx.lifetimeSignal.addEventListener('abort', dispose, { once: true });
	}
	return { dispose };
}

// ── Drag session ─────────────────────────────────────────────────────────────

function startSession(
	ctx: ReorderDragContext,
	dragHost: HTMLElement
): { begin(e: PointerEvent): void } | null {
	const fromPath = pathFor(dragHost);
	const fromIndex = indexOf(dragHost);
	const group = dragHost.parentElement;
	if (!fromPath || fromIndex === null || !group) return null;
	// Where in the path the unit's own index sits, as `indexOf` reads it.
	const depth = fromPath.length - (dragHost.getAttribute('data-block-path') ? 1 : 2);
	const node = blockNodeAt(ctx.getDoc(), fromPath);
	const label = node ? ghostLabel(dragHost, node, ctx.reading) : 'Block';
	// The container this unit moves within (null at top level). Marked for the drag's
	// duration so a move confined to it reads as intentional, not broken.
	const scopeEl = scopeBox(group);
	// Declared, not read off boxes: one child alone can't show which way its siblings run.
	const parent = blockNodeAt(ctx.getDoc(), fromPath.slice(0, -1));
	const sideways = !!parent && tryGetBlockKindDescriptor(parent.kind)?.layout === 'strip';

	// The index of the sibling the line shows the drop before.
	let before: number | null = null;
	let landing: number[] | null = null;

	/** The container the line is drawn in, as its children's paths read now. */
	function groupPath(): string | null {
		const child = group!.querySelector<HTMLElement>(':scope > .reorder-host');
		return (child && pathFor(child)?.slice(0, depth).join()) ?? null;
	}

	function siblings(): { index: number; rect: DOMRect }[] {
		const out: { index: number; rect: DOMRect }[] = [];
		for (const el of Array.from(group!.children)) {
			if (!(el instanceof HTMLElement)) continue;
			if (!el.classList.contains('reorder-host')) continue;
			const index = indexOf(el);
			if (index !== null) out.push({ index, rect: el.getBoundingClientRect() });
		}
		out.sort((a, b) => a.index - b.index);
		return out;
	}

	function process(clientX: number, clientY: number): void {
		const sibs = siblings();
		const last = sibs.at(-1);
		let rawR = last ? last.index + 1 : fromIndex! + 1;
		let line = last ? lineAt(last.rect, true) : null;
		for (const s of sibs) {
			const pointerBefore = sideways
				? clientX < s.rect.left + s.rect.width / 2
				: clientY < s.rect.top + s.rect.height / 2;
			if (pointerBefore) {
				rawR = s.index;
				line = lineAt(s.rect, false);
				break;
			}
		}
		before = rawR;
		ctx.overlay.setGhost({ clientX, clientY, label });
		if (line) ctx.overlay.setLine(line);
	}

	/** The line at the start or the end edge of `rect`, across a stack or down a strip. */
	function lineAt(rect: DOMRect, end: boolean) {
		if (sideways)
			return { left: end ? rect.right : rect.left, top: rect.top, width: 2, height: rect.height };
		return { left: rect.left, top: end ? rect.bottom : rect.top, width: rect.width };
	}

	return {
		begin(down: PointerEvent) {
			const held = ctx.holdBlock(fromPath!);
			scopeEl?.classList.add('reorder-scope');
			createPointerDragSession(down, {
				// The grip sets `touch-action: none`, so a finger on it drags the block.
				touch: 'own',
				onMove: (p) => process(p.clientX, p.clientY),
				// A drop commits only on release, never on cancel, Escape or unmount.
				onEnd: (reason) => {
					const from = landing?.[depth];
					if (reason !== 'up' || !landing || from === undefined || before === null) return;
					if (landing.slice(0, depth).join() !== groupPath()) return;
					// Removing the dragged block shifts later indices down one, so a downward drop
					// lands where the line showed.
					const to = before <= from ? before : before - 1;
					if (to !== from) void ctx.moveReorderUnit(landing, to);
				},
				// Runs before `onEnd`; nothing moves once a write landed inside the block.
				onTeardown: () => {
					landing = held?.now()?.start.path ?? null;
					held?.release();
					scopeEl?.classList.remove('reorder-scope');
					ctx.overlay.setGhost(null);
					ctx.overlay.setLine(null);
				},
				autoScroll: {
					getTargets: () => {
						const host = ctx.getScrollHost();
						return host ? [host] : [];
					}
				},
				escape: true,
				disableUserSelect: true,
				lifetimeSignal: ctx.lifetimeSignal
			});
			// Draw from the pointer-down point before any move, so a release without moving
			// still commits a drop.
			process(down.clientX, down.clientY);
		}
	};
}

// ── Element → path / index ───────────────────────────────────────────────────

// A `.list-item-block` carries no `data-block-path`, so borrow a descendant block-host's;
// resolveReorderUnit climbs back to the list item either way.
function pathFor(host: HTMLElement): number[] | null {
	if (host.getAttribute('data-block-path')) return readBlockPath(host);
	return readBlockPath(host.querySelector('[data-block-path]'));
}

// A block-host's own path tail; for a list item, its inner content path's
// second-to-last entry.
function indexOf(host: HTMLElement): number | null {
	if (host.getAttribute('data-block-path')) return readBlockPath(host)?.at(-1) ?? null;
	return readBlockPath(host.querySelector('[data-block-path]'))?.at(-2) ?? null;
}

/**
 * The ghost's label: a table's shape, the name a kind declares for a block whose text reads badly
 * as one (a formula's source), and otherwise the block's first words.
 */
function ghostLabel(host: HTMLElement, node: NodeView, reading: InlineReading): string {
	const descriptor = tryGetBlockKindDescriptor(node.kind);
	if (isGridDescriptor(descriptor)) return tableLabel(host);
	if (descriptor?.dragLabel) return descriptor.dragLabel;
	// Before the text: a linked picture shows its link's bytes as text in source mode.
	if (isImageOnlyParagraph(node, reading)) return 'Image';
	const text = (host.textContent ?? '').trim().replace(/\s+/g, ' ');
	if (!text) return 'Block';
	return text.length > 40 ? text.slice(0, 40) + '…' : text;
}

/**
 * The box a drag inside a container is confined to: the whole container as drawn (a quote's bar
 * and padding included), found from the child list marked as one whose children reorder.
 */
function scopeBox(group: HTMLElement): HTMLElement | null {
	if (!group.hasAttribute('data-reorder-scope')) return null;
	const host = group.parentElement?.closest('.block-host');
	if (!host) return null;
	return (
		Array.from(host.children).find((child): child is HTMLElement => child.contains(group)) ?? null
	);
}

/** Rows by columns: the shape is what tells one table from another at a glance. */
function tableLabel(host: HTMLElement): string {
	const rows = host.querySelectorAll('.table-row').length;
	const cols = host.querySelector('.table-row')?.childElementCount ?? 0;
	if (rows === 0 || cols === 0) return 'Table';
	return `Table · ${rows} × ${cols}`;
}
