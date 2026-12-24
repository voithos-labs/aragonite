<script lang="ts">
	import { setContext, getContext, untrack } from 'svelte';
	import { rendered } from '../../../rendered';
	import type { CellPosition, TableAxisAction, TableContext } from '../../../action-contracts';
	import {
		CURSOR_END,
		CURSOR_START,
		entryEdge,
		type BlockComponent,
		type StickyColumnDirection
	} from '../../../block-component';
	import type { NodeView } from '../../../core/node-views';
	import {
		EDITOR_DOC_KEY,
		EDITOR_SERVICES_KEY,
		TABLE_CONTEXT_KEY,
		type EditorDoc,
		type EditorServices
	} from '../../../editor-keys';
	import { metadataOf } from '../../../core/nodes';
	import { asEditorX, docPathFrom } from '../../../core/coordinate-spaces';
	import { observeResize } from '../../../windowing/observe-resize';
	import { placeCaret } from '../../../selection/place-caret';
	import { holdsSelection } from '../../../selection/held-selection';
	import { columnNearestX } from './cell-x-mapping';
	import { cellAtPoint, installCellDragListener, mountedRowEls, rowCellEls } from './cell-pointer';
	import { tableCaretAtPoint } from './table-caret-at-point';
	import { selectedCells } from './selected-cells';
	import { useContainerWindowing } from '../../../windowing/use-container-windowing.svelte';
	import { windowSlicer } from '../../../windowing/window-slice';
	import { useWindowFloor } from '../../../windowing/use-window-floor.svelte';
	import { componentAt, type ChildList } from '../../../block-lists/child-list';
	import { createContainerActions } from '../../../editor-actions/nested/container-actions';
	import { createTableMutationsContext } from '../../../editor-actions/table-context';
	import TableRowBlock from './TableRowBlock.svelte';
	import TableActionMenu from './TableActionMenu.svelte';
	import MenuIcon from '../../menu/MenuIcon.svelte';
	import { ADD_COLUMN_RIGHT, ADD_ROW_BELOW, TABLE_ACTIONS } from '../../../a11y-strings';
	import { POINTER_GESTURE_ATTR } from '../../../selection/pointer-gesture';
	import { tableMenuItems } from './table-menu-model';
	import { anchorOn } from '../../menu/menu-anchor.svelte';
	import type { ClipboardAction } from '../../menu/clipboard-actions';
	import { showSideways } from '../../../windowing/scroll-owner';
	import type { BlockSpan, HeldPlace } from '../../../selection/range-bytes';

	let {
		node,
		index,
		myPath
	}: {
		node: NodeView;
		index: number;
		myPath: number[];
	} = $props();

	const {
		state: rowsState,
		parent: { focus: focusActions, containerEdit: parentContainerEdit }
	} = createContainerActions({
		getNode: () => node,
		getIndex: () => index,
		getPath: () => myPath,
		childList: () => rowList
	});
	const {
		controller,
		// The table holds only the column write its exits need; every other caret memory call is
		// the cell's, through the shared editable surface.
		caretMemory: { captureColumn: captureExitColumn },
		selection,
		caretWriter,
		menuPresence,
		caretLanding,
		rangeCoverage,
		finger,
		holdSpan,
		scrollOwner
	} = getContext<EditorServices>(EDITOR_SERVICES_KEY);
	const {
		editorRoot: getEditorRoot,
		widthVersion: getWidthVersion,
		lifetime: editorLifetime,
		reading
	} = getContext<EditorDoc>(EDITOR_DOC_KEY);
	// Every menu item changes the table, so reading mode refuses to open it and the
	// browser's own context menu, with Copy, shows instead.
	const readOnly = $derived(reading.mode() === 'reading');

	const meta = $derived(metadataOf(node, 'table'));
	const rowCount = $derived(node.children?.length ?? 0);
	const columnCount = $derived(meta.columnCount);

	// A column move changes neither the count nor the width, so the width floors below also key
	// on the header row's cell bytes (not its ids, which an unmounted header row lacks).
	const columnStructureToken = $derived(
		// The grammar keeps a cell to one line, so a newline joiner cannot be confused for content.
		(node.children?.[0]?.children ?? []).map((cell) => cell.raw).join('\n')
	);

	// Plain `let`, not $state: writes happen during keyed-each reconcile via
	// the focusout handler, which Svelte 5 traps as state_unsafe_mutation.
	let focusedCell: { rowIdx: number; colIdx: number } | null = null;
	// The reactive mirror the edge affordances read, written a render after the plain one so
	// a focusout fired mid-reconcile never mutates state inside the render.
	let caretCell = $state<{ rowIdx: number; colIdx: number } | null>(null);
	function mirrorCaretCell(): void {
		void rendered().then(() => {
			caretCell = focusedCell;
		});
	}
	let tableEl: HTMLDivElement | undefined = $state();

	// ── Virtual rendering (row windowing) ───────────────────────────────

	const windowing = useContainerWindowing({
		getParentPath: () => myPath,
		getChildren: () => node.children ?? [],
		getChildIds: () => rowsState.innerBlockIds,
		getBytes: () => ({ raw: node.raw, spans: node.childSpans }),
		// The .table-block grid is the content origin: it holds the spacers and the rows.
		getListEl: () => tableEl ?? null
	});

	let win = $derived(windowing.window);
	useWindowFloor(
		() => tableEl,
		() => win,
		scrollOwner.afterMeasures
	);
	const sliceWindow = windowSlicer<NodeView>();
	let slice = $derived(sliceWindow(node.children ?? [], rowsState.innerBlockIds, win));

	const rowList: ChildList = {
		count: () => rowCount,
		refs: rowsState.refSlots,
		windowing
	};

	// Each column holds the widest cell any mounted row has shown, so a column does not narrow
	// as row windowing unmounts its widest cell. The floor only grows.
	let columnMaxWidths = $state<number[]>([]);

	const trackTemplate = $derived(
		Array.from({ length: columnCount }, (_, c) => {
			const floor = Math.max(80, columnMaxWidths[c] ?? 0);
			return `minmax(${floor}px, max-content)`;
		}).join(' ')
	);

	let measuredColumnEpoch = '';

	// A new measure token clears the stale maxima; otherwise the floors only grow and write state
	// only on an increase, so the effect stops re-running.
	$effect(() => {
		void win;
		const epoch = `${columnCount}:${getWidthVersion?.() ?? 0}:${columnStructureToken}`;
		untrack(() => {
			if (epoch !== measuredColumnEpoch) {
				measuredColumnEpoch = epoch;
				columnMaxWidths = [];
			}
			growColumnFloors();
		});
	});

	function growColumnFloors(): void {
		if (!tableEl || columnCount === 0) return;
		const next = columnMaxWidths.slice();
		let grew = false;
		for (const rowEl of mountedRowEls(tableEl)) {
			const cells = rowCellEls(rowEl);
			for (let c = 0; c < cells.length && c < columnCount; c++) {
				const width = cells[c].getBoundingClientRect().width;
				if (width > (next[c] ?? 0)) {
					next[c] = width;
					grew = true;
				}
			}
		}
		if (grew) columnMaxWidths = next;
	}

	// ── Table context (cell coordination) ──────────────────────────────────

	function rowRefAt(rowIdx: number): BlockComponent | undefined {
		return rowsState.innerBlockRefs[rowIdx];
	}

	function offsetForPosition(position: CellPosition): number {
		if (position === 'start') return 0;
		if (position === 'end') return CURSOR_END;
		return position;
	}

	function focusCell(rowIdx: number, colIdx: number, position: CellPosition): void {
		rowRefAt(rowIdx)?.focusByPath?.([colIdx], offsetForPosition(position));
		revealColumn(rowIdx, colIdx);
	}

	// The grid is its own horizontal scroller and a cell's focus never scrolls (a click must not
	// jump the page), so a column reached by keyboard or by a move is brought into the box here.
	function revealColumn(rowIdx: number, colIdx: number): void {
		const cell = cellElementAt(rowIdx, colIdx);
		if (cell) showSideways(cell, () => cell.getBoundingClientRect());
	}

	const mutations = createTableMutationsContext({
		reading,
		get node() {
			return node;
		},
		get myPath() {
			return myPath;
		},
		get rowsState() {
			return rowsState;
		},
		get focusedCell() {
			return focusedCell;
		},
		parentContainerEdit,
		controller
	});

	const ctx: TableContext = {
		focusCell(rowIdx, colIdx, position) {
			focusCell(rowIdx, colIdx, position);
			focusActions.followArrival([...myPath, rowIdx, colIdx]);
		},
		revealColumn,
		exitUpward(stickyX) {
			captureExitColumn(asEditorX(stickyX));
			focusActions.moveFocus(myPath[myPath.length - 1] - 1, {
				stickyColumnFrom: 'below'
			});
		},
		exitDownward(stickyX) {
			captureExitColumn(asEditorX(stickyX));
			focusActions.moveFocus(myPath[myPath.length - 1] + 1, {
				stickyColumnFrom: 'above'
			});
		},
		openCellMenu(rowIdx, colIdx) {
			const rect = cellElementAt(rowIdx, colIdx)?.getBoundingClientRect();
			openMenuAtCell(rowIdx, colIdx, rect ? rect.left : 0, rect ? rect.bottom : 0);
		},
		notifyCellFocused(rowIdx, colIdx) {
			focusedCell = { rowIdx, colIdx };
			mirrorCaretCell();
		},
		notifyCellBlurred() {
			focusedCell = null;
			mirrorCaretCell();
		},
		...mutations
	};

	setContext(TABLE_CONTEXT_KEY, ctx);

	// ── Cell menu ──────────────────────────────────────────────────────────

	// clipboardSel is the cell's selection captured at right-click, before the menu steals
	// focus; null for an empty cell with no caret.
	type CellSelection = { start: number; end: number };
	let menu = $state<{
		x: number;
		y: number;
		clipboardSel: CellSelection | null;
		/** Whether the user held a selection as the menu opened, which Cut and Copy act on. */
		selected: boolean;
		/** Whether the editor held that selection (a rectangle, a range across blocks), which the
		 *  cell's own offsets don't describe. */
		editorRange: boolean;
		/** Where the cell's caret sat when Mod+K there would edit a link or widget, else null. */
		editLinkAt: number | null;
		/** Re-reads the open point where its element is now (scroll, resize). */
		anchor?: () => { x: number; y: number } | null;
	} | null>(null);

	// The menu's cell held as bytes, so a row written above keeps the row it was opened on.
	let menuCell = $state.raw<HeldPlace<BlockSpan> | null>(null);
	const menuTarget = $derived.by(() => {
		const at = menu && menuCell?.now();
		return at ? { rowIdx: at.path[at.path.length - 2], colIdx: at.path[at.path.length - 1] } : null;
	});
	// A write inside the cell closes the menu; whatever closes it lets go of the cell.
	$effect(() => {
		if (menu && !menuTarget) menu = null;
	});
	$effect(() => {
		const held = menu && menuCell;
		return () => held?.release();
	});

	const menuItems = $derived(
		menu && menuTarget
			? tableMenuItems(
					menuTarget,
					{ rowCount, colCount: columnCount },
					meta.alignments ?? [],
					menu.selected,
					menu.editLinkAt !== null
				)
			: []
	);

	// The add-column and add-row strips show on hover, and stay shown while the caret is in the
	// last column or row.
	const addAffordance = $derived({
		column: !readOnly && caretCell?.colIdx === columnCount - 1,
		row: !readOnly && caretCell?.rowIdx === rowCount - 1
	});
	let addGeometry = $state<{ left: number; top: number; width: number; height: number } | null>(
		null
	);
	$effect(() => {
		const el = tableEl;
		if (readOnly || !el) {
			addGeometry = null;
			return;
		}
		const measure = () => {
			addGeometry = {
				left: el.offsetLeft,
				top: el.offsetTop,
				width: el.offsetWidth,
				height: el.offsetHeight
			};
		};
		void rendered().then(measure);
		return observeResize(el, measure);
	});

	// A finger has no right-click, so the focused cell carries a button to its menu, centred on
	// the cell's top-right corner and hidden while the grid's scroll hides that corner.
	const showCellButton = $derived(finger() && !readOnly && !menu && caretCell !== null);
	let cellButtonAt = $state<{ left: number; top: number } | null>(null);
	$effect(() => {
		const el = tableEl;
		const host = el?.parentElement;
		const cell = showCellButton ? caretCell : null;
		if (!el || !host || !cell) {
			cellButtonAt = null;
			return;
		}
		const measure = () => {
			const corner = cellElementAt(cell.rowIdx, cell.colIdx)?.getBoundingClientRect();
			const grid = el.getBoundingClientRect();
			const box = host.getBoundingClientRect();
			const seen = corner && corner.right >= grid.left && corner.right <= grid.right + 1;
			cellButtonAt = seen
				? { left: corner.right - box.left - host.clientLeft, top: corner.top - box.top }
				: null;
		};
		measure();
		el.addEventListener('scroll', measure, { passive: true });
		const stopResize = observeResize(el, measure);
		return () => {
			el.removeEventListener('scroll', measure);
			stopResize();
		};
	});

	// The button cancels its mousedown, not its pointerdown, so the cell keeps focus and WebKit
	// still sends the click, which it drops after a cancelled touch pointerdown.
	function openFocusedCellMenu(): void {
		if (caretCell) ctx.openCellMenu(caretCell.rowIdx, caretCell.colIdx);
	}

	function cellRefAt(rowIdx: number, colIdx: number): BlockComponent | null {
		return componentAt(rowList, [rowIdx, colIdx]);
	}

	// Capture the cell's selection now, before a menu-item click moves focus off it, so
	// Cut/Copy have a range to act on.
	function openMenuAtCell(rowIdx: number, colIdx: number, x: number, y: number): void {
		const cell = cellRefAt(rowIdx, colIdx);
		const clipboardSel = cell?.getSelectionOffsets?.() ?? null;
		const cellEl = cellElementAt(rowIdx, colIdx);
		const anchor = cellEl ? anchorOn(cellEl, { x, y }) : undefined;
		const root = getEditorRoot();
		const selected = !!root && holdsSelection(selection, root);
		// The press left the caret where it landed unless the selection held it; a range the editor
		// holds keeps the menu to the clipboard rows.
		const editsLink = !selection.ownsRange && (cell?.isCommandActive?.('link.openCard') ?? false);
		const editLinkAt = editsLink ? (cell?.getCursorOffset() ?? null) : null;
		const path = [...myPath, rowIdx, colIdx];
		const raw = node.children?.[rowIdx]?.children?.[colIdx]?.raw ?? '';
		menuCell = holdSpan({ path, start: 0, end: raw.length });
		const editorRange = selection.ownsRange;
		menu = { x, y, clipboardSel, selected, editorRange, editLinkAt, anchor };
	}

	// `preventDefault` only over a cell, so a right-click in the table's padding gaps keeps
	// the browser's menu. A finger's long press is left to the editor root, which opens nothing.
	function openCellMenu(e: MouseEvent): void {
		if (readOnly || !tableEl || finger()) return;
		const cell = cellAtPoint(e.clientX, e.clientY, tableEl);
		if (!cell) return;
		e.preventDefault();
		openMenuAtCell(cell.rowIdx, cell.colIdx, e.clientX, e.clientY);
	}

	// Through the caret landing, which mounts the row: it can scroll out of the row window while
	// the menu is open. A range the cell held comes back whole, as Escape leaves it.
	async function closeMenuRestoringFocus(): Promise<void> {
		if (!menu || !menuTarget) return;
		const { clipboardSel: held, editorRange } = menu;
		const { rowIdx, colIdx } = menuTarget;
		menu = null;
		await rendered();
		const path = [...myPath, rowIdx, colIdx];
		if (held && held.start !== held.end && !editorRange) {
			const ends = { anchor: { path, offset: held.start }, focus: { path, offset: held.end } };
			await caretLanding.restore(ends, { reveal: 'mount' });
			return;
		}
		const offset = held?.start ?? CURSOR_START;
		await caretLanding.land({ path: docPathFrom(path), offset }, { reveal: 'mount' });
	}

	// A right-click places no caret, so without this an action's follow-the-focus reads no
	// focused cell and lands in column 0, or row 0, of what it moved.
	function seatMenuCaret(): void {
		if (!menu || !menuTarget) return;
		const { rowIdx, colIdx } = menuTarget;
		focusCell(rowIdx, colIdx, menu.clipboardSel?.start ?? 'start');
	}

	async function runAction(action: TableAxisAction, axisIdx: number): Promise<void> {
		if (!menu) return;
		seatMenuCaret();
		await ctx[action](axisIdx);
		menu = null;
	}

	async function runClipboard(action: ClipboardAction): Promise<void> {
		if (!menu || !menuTarget) return;
		const { rowIdx, colIdx } = menuTarget;
		const sel = menu.clipboardSel ?? { start: 0, end: 0 };
		menu = null;
		await cellRefAt(rowIdx, colIdx)?.applyMenuClipboard?.(action, sel);
	}

	// The menu took focus, so the caret goes back where Mod+K would read it first.
	function runEditLink(): void {
		if (!menu || !menuTarget || menu.editLinkAt === null) return;
		const { rowIdx, colIdx } = menuTarget;
		focusCell(rowIdx, colIdx, menu.editLinkAt);
		menu = null;
		cellRefAt(rowIdx, colIdx)?.runCommand?.('link.openCard');
	}

	async function runAlign(alignment: 'left' | 'center' | 'right'): Promise<void> {
		if (!menu || !menuTarget) return;
		const { colIdx } = menuTarget;
		seatMenuCaret();
		await ctx.setColumnAlignment(colIdx, alignment);
		menu = null;
	}

	// ── Sticky column resets when focus leaves the table ───────────────────

	$effect(() => {
		if (!tableEl) return;
		const el = tableEl;
		const handler = (e: FocusEvent) => {
			const next = e.relatedTarget as Node | null;
			if (next && el.contains(next)) return;
			focusedCell = null;
		};
		el.addEventListener('focusout', handler);
		return () => el.removeEventListener('focusout', handler);
	});

	// ── BlockComponent interface ───────────────────────────────────────────

	export const editable = true;
	export const focusable = true;

	// One integer cannot address a cell, so an entry offset lands in the first or the last cell; a
	// caller that names a cell uses `focusByPath`.
	function entryCell(offset: number): { rowIdx: number; colIdx: number; at: number } {
		const edge = entryEdge(offset);
		return edge.child === 'first'
			? { rowIdx: 0, colIdx: 0, at: edge.offset }
			: { rowIdx: rowCount - 1, colIdx: columnCount - 1, at: edge.offset };
	}

	export const focus = placeCaret(selection, caretWriter, (offset: number) => {
		if (rowCount === 0) return;
		const { rowIdx, colIdx, at } = entryCell(offset);
		focusCell(rowIdx, colIdx, at);
	});

	export function parkCaret(offset: number): void {
		if (rowCount === 0) return;
		const { rowIdx, colIdx, at } = entryCell(offset);
		cellRefAt(rowIdx, colIdx)?.parkCaret?.(at);
	}

	export function focusAtColumn(x: number, from: StickyColumnDirection): void {
		if (rowCount === 0) return;
		const targetRow = from === 'above' ? 0 : rowCount - 1;
		focusCell(targetRow, columnNearestX(asEditorX(x), collectColumnRects()), 'start');
	}

	export function focusByPath(path: number[], offset: number): void {
		const [rowIdx, colIdx, ...rest] = path;
		rowRefAt(rowIdx)?.focusByPath?.([colIdx, ...rest], offset);
	}

	export function childList(): ChildList {
		return rowList;
	}

	// See `focus()`: two-dimensional, so there is no single offset; `getCursorPosition` has it.
	export function getCursorOffset(): number | null {
		return null;
	}

	export function getCursorPosition(): { path: number[]; offset: number } | null {
		if (!focusedCell) return null;
		const { rowIdx, colIdx } = focusedCell;
		const rowRef = rowsState.innerBlockRefs[rowIdx];
		const subPos = rowRef?.getCursorPosition?.();
		if (subPos) return { path: [rowIdx, ...subPos.path], offset: subPos.offset };
		// Reading mode has no caret, so a cell it focused (a jump, a Tab) reports none.
		return readOnly ? null : { path: [rowIdx, colIdx], offset: 0 };
	}

	export function measurePartialRects(start: number, end: number): DOMRect[] {
		if (!tableEl || rowCount === 0) return [];
		const cells = selectedCells({
			grid: rangeCoverage()?.grid ?? null,
			myPath,
			start,
			end,
			rowCount,
			columnCount
		});
		const rects: DOMRect[] = [];
		for (const { rowIdx, colIdx } of cells) {
			const cellEl = cellElementAt(rowIdx, colIdx);
			if (!cellEl) continue;
			rects.push(cellEl.getBoundingClientRect());
		}
		return rects;
	}

	export function cellRect(rowIdx: number, colIdx: number): DOMRect | null {
		const cellEl = cellElementAt(rowIdx, colIdx);
		return cellEl ? cellEl.getBoundingClientRect() : null;
	}

	export function mountedRowWindow(): { start: number; end: number } {
		return { start: win.start, end: win.end };
	}

	// A press beside the table starts the cell drag from the nearest cell, so a drag from the
	// margin grows the same rectangle a drag from that cell would.
	export function startDragAtPoint(clientX: number, clientY: number, e: PointerEvent): boolean {
		if (!tableEl || readOnly) return false;
		const host = tableEl.parentElement;
		const target = host ? tableCaretAtPoint(host, clientX, clientY) : null;
		const editorRoot = getEditorRoot();
		if (!target || !editorRoot) return false;
		const [rowIdx, colIdx] = target.path;
		installCellDragListener(
			{ editorRoot, selection, caretWriter, lifetimeSignal: editorLifetime, touch: 'browser' },
			{ tableEl, tablePath: myPath.slice(), rowIdx, colIdx, columnCount },
			e
		);
		return true;
	}

	function cellElementAt(rowIdx: number, colIdx: number): HTMLElement | null {
		if (!tableEl) return null;
		if (rowIdx < 0 || rowIdx >= rowCount || colIdx < 0 || colIdx >= columnCount) return null;
		const rowEl = tableEl.querySelector(`:scope > [data-table-row-idx="${rowIdx}"]`);
		if (!rowEl) return null;
		return rowCellEls(rowEl)[colIdx] ?? null;
	}

	void ({
		editable,
		focusable,
		focus,
		parkCaret,
		focusAtColumn,
		focusByPath,
		childList,
		getCursorOffset,
		getCursorPosition,
		measurePartialRects,
		cellRect
	} satisfies BlockComponent);

	function collectColumnRects(): { left: number; right: number }[] {
		if (!tableEl || rowCount === 0) return [];
		const firstRowEl = mountedRowEls(tableEl)[0];
		if (!firstRowEl) return [];
		const editorRoot = getEditorRoot();
		if (!editorRoot) return [];
		// Editor-relative space, matching the captured sticky X.
		const editorLeft = editorRoot.getBoundingClientRect().left;
		return rowCellEls(firstRowEl).map((c) => {
			const r = c.getBoundingClientRect();
			return { left: r.left - editorLeft, right: r.right - editorLeft };
		});
	}
</script>

<!-- Delegated listeners for the cell grid, since the cells are what the user interacts with. -->
<div
	bind:this={tableEl}
	class="table-block"
	role="table"
	style:grid-template-columns={trackTemplate}
	oncontextmenu={openCellMenu}
>
	<!-- No whitespace between the blocks: a stray text node joins the raw-offset traversal
	     and shifts a remembered caret (browser/offsets.ts). -->
	{#if win.active}
		<div class="vr-spacer" style="height: {win.topSpacerPx}px"></div>
	{/if}{#each slice.entries as entry (entry.id)}
		<TableRowBlock
			node={entry.node}
			index={entry.index}
			id={entry.id}
			{columnCount}
			{rowCount}
			alignments={meta.alignments ?? []}
			myPath={[...myPath, entry.index]}
			slots={rowsState.refSlots}
		/>
	{/each}{#if win.active}
		<div class="vr-spacer" style="height: {win.bottomSpacerPx}px"></div>
	{/if}{#if menu}
		<TableActionMenu
			items={menuItems}
			x={menu.x}
			y={menu.y}
			onaction={runAction}
			onclipboard={runClipboard}
			onalign={runAlign}
			oneditlink={runEditLink}
			anchor={menu.anchor}
			onclose={() => (menu = null)}
			onescape={closeMenuRestoringFocus}
			{menuPresence}
		/>
	{/if}
</div>
{#if addGeometry}<div
		class="table-add-zone table-add-zone-column"
		class:table-add-pinned={addAffordance.column}
		style="left:{addGeometry.left +
			addGeometry.width}px;top:{addGeometry.top}px;height:{addGeometry.height}px"
	>
		<button
			type="button"
			class="table-add table-add-column"
			aria-label={ADD_COLUMN_RIGHT}
			title={ADD_COLUMN_RIGHT}
			onmousedown={(e) => e.preventDefault()}
			onclick={() => void ctx.insertColumnRight(columnCount - 1)}
		>
			<MenuIcon name="plus" size={12} />
		</button>
	</div>
	<div
		class="table-add-zone table-add-zone-row"
		class:table-add-pinned={addAffordance.row}
		style="left:{addGeometry.left}px;top:{addGeometry.top +
			addGeometry.height}px;width:{addGeometry.width}px"
	>
		<button
			type="button"
			class="table-add table-add-row"
			aria-label={ADD_ROW_BELOW}
			title={ADD_ROW_BELOW}
			onmousedown={(e) => e.preventDefault()}
			onclick={() => void ctx.insertRowBelow(rowCount - 1)}
		>
			<MenuIcon name="plus" size={12} />
		</button>
	</div>{/if}{#if cellButtonAt}<button
		type="button"
		class="table-cell-menu"
		tabindex="-1"
		aria-label={TABLE_ACTIONS}
		aria-haspopup="menu"
		{...{ [POINTER_GESTURE_ATTR]: '' }}
		style:left="{cellButtonAt.left}px"
		style:top="{cellButtonAt.top}px"
		onmousedown={(e) => e.preventDefault()}
		onclick={openFocusedCellMenu}
	>
		<MenuIcon name="ellipsis-vertical" size={14} />
	</button>{/if}

<style>
	.table-block {
		display: grid;
		/* Rows keep their own heights while the box is held at its table height (`useWindowFloor`);
		   a row stretched into that hold would measure it back as its own height. */
		align-content: start;
		width: max-content;
		max-width: 100%;
		overflow-x: auto;
		scrollbar-width: thin;
		scrollbar-color: var(--color-border) transparent;
		/* The two sides the cells do not draw; see `.table-cell`. */
		border-top: 1px solid var(--color-border);
		border-left: 1px solid var(--color-border);
	}
	/* The edge strips sit outside the grid's scroller, starting at the table's edge so they never
	   cover a cell; `.table-add-pinned` means the caret holds them open. */
	.table-add-zone {
		position: absolute;
		z-index: 3;
		display: flex;
	}
	.table-add-zone-column {
		width: 28px;
		padding-left: 4px;
		align-items: stretch;
	}
	.table-add-zone-row {
		height: 22px;
		padding-top: 4px;
		flex-direction: column;
		align-items: stretch;
	}
	.table-add {
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 1px solid var(--color-border);
		border-radius: 3px;
		background: var(--color-bg-secondary);
		color: var(--color-ui-muted);
		cursor: pointer;
		opacity: 0;
		transition: opacity 120ms ease-out;
	}
	.table-add-pinned .table-add {
		opacity: 0.7;
	}
	.table-add-zone:hover .table-add,
	.table-add:focus-visible {
		opacity: 1;
		color: var(--color-text-primary);
	}
	.table-add-column {
		width: 18px;
	}
	.table-add-row {
		height: 16px;
	}
	@media (prefers-reduced-motion: reduce) {
		.table-add {
			transition: none;
		}
	}
	/* A quiet dot on the cell's corner; a wider box would take taps on the next cell's text. */
	.table-cell-menu {
		position: absolute;
		z-index: 3;
		width: 30px;
		height: 30px;
		margin: -15px 0 0 -15px;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-ui-muted);
		touch-action: manipulation;
		-webkit-tap-highlight-color: transparent;
	}
	.table-cell-menu :global(svg) {
		box-sizing: content-box;
		padding: 3px;
		border: 1px solid var(--color-border);
		border-radius: 50%;
		background: var(--color-bg-secondary);
	}
	/* Spacers are direct grid children; span all columns to reserve a full row band. */
	.vr-spacer {
		grid-column: 1 / -1;
	}
	/* Fallback for Chromium versions that don't honor `scrollbar-width`. */
	.table-block::-webkit-scrollbar {
		height: 6px;
	}
	.table-block::-webkit-scrollbar-track {
		background: transparent;
	}
	.table-block::-webkit-scrollbar-thumb {
		background: var(--color-border);
		border-radius: 3px;
	}
	.table-block::-webkit-scrollbar-thumb:hover {
		background: var(--color-ui-dulled);
	}
</style>
