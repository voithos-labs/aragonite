/**
 * Editor-root menus: the block context menu (a right-click on a block runs its kind's actions and
 * its plugin type's rows; prose and a selection get the clipboard rows, the plugins' selection
 * action rows, and prose an insert flyout; each menu here but a selected range's has Move up and Move
 * down; over a link or a widget that goes somewhere, an "Edit link" row first; over an image, its
 * copy rows beside Copy; and inside a plugin type's block, that type's rows as one flyout).
 * The open menu is `$state` in `Editor.svelte`, written through `setMenu`; a menu takes no focus,
 * so the caret it acts on stays exactly where it is.
 */

import type { BlockEditActions } from '../../action-contracts';
import { BLOCK_ACTIONS_LABEL } from '../../a11y-strings';
import type { NodeView } from '../../core/node-views';
import type { DocumentGetter } from '../../editor-keys';
import type { PresentationMode } from '../../presentation-mode';
import type { PluginActivation } from '../../schema/plugin-activation';
import type { Draft, DraftSpec } from '../../schema/drafts';
import { rewrittenClip } from '../../selection/cross-block/range-paste';
import { readBlocks } from '../../core/parser';
import { rowMarkdown, type InsertRow } from '../../schema/insert-catalogue';
import type { MenuEntry } from '../menu/BlockMenu.svelte';
import { anchorOn, type Point } from '../menu/menu-anchor.svelte';
import {
	clipboardRows,
	runClipboardAction,
	type ClipboardAction,
	type ClipboardRow,
	type MenuClipboard
} from '../menu/clipboard-actions';
import {
	blockActionsFor,
	blockNoun,
	type BlockActionContext,
	type BlockContextAction
} from '../menu/default-context-actions';
import { isProseLeaf } from '../../schema/page-role';
import { pictureImages } from '../../core/inline/picture';
import {
	copyBlockToClipboard,
	writeClipboardPayload,
	type ClipboardWrite
} from '../../browser/clipboard';
import { wrapCopy } from '../../schema/inline-construct-policy';
import { pictureFieldsOf } from '../image/picture-copy';
import { copyablePicture, pictureCopyRows, type PictureRow } from '../menu/picture-rows';
import { widgetNodeIn } from '../blocks/text/widget-adjacency';
import { widgetSourceRange } from '../../core/inline/widget-shell';
import { findSurfacePathForElement } from '../../selection/path-lookup';
import type { Reading } from '../../schema/reading';
import { readBlockPath } from '../../selection/path-lookup';
import { blockNodeAt } from '../../tree-operations/node-primitives';
import type { EditorContributions } from '../../schema/editor-contributions';
import { makingOf } from '../../schema/block-type';
import { holdsSelection, selectionCoversPoint } from '../../selection/held-selection';
import type { SelectionState } from '../../selection/selection-state.svelte';
import { documentLineEnding, trimTrailingLineEnding } from '../../core/lines';
import { stampWrites, type DocumentStamps } from '../../editor-actions/commit/document-stamp';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { checkMenuOverSelection } from '../../invariants/menu-over-selection';
import type { ActionGroup, ActionRows, SelectionActions } from './selection-actions';
import { holdBlock, type DocumentBytes, type HeldRange } from '../../selection/range-bytes';

export interface BlockMenuModel {
	x: number;
	y: number;
	anchor: () => { x: number; y: number };
	items: MenuEntry[];
	label: string;
	pick: (id: string) => void;
	/** Called once when the menu closes or another replaces it; a redraw of the same menu keeps it. */
	closed?: () => void;
	/** Told as the pointer comes onto the menu (true) and leaves it (false). */
	pointer?: (inside: boolean) => void;
	/** Whether the menu takes ArrowUp, ArrowDown and Enter from the caret: false for rows a resting
	 *  pointer opened, which leave the caret every key but Escape. */
	takesKeys: boolean;
}

export interface RootMenusDeps {
	/** Getters, never values: the root binds after construction and the mode moves. */
	get editorEl(): HTMLElement | undefined;
	get mode(): PresentationMode;
	getDoc: DocumentGetter;
	isHostChrome(node: Node | null): boolean;
	blockEdit: Pick<BlockEditActions, 'deleteBlock' | 'replaceRaw'>;
	/** A draft watching the block at `path`, which a write from anywhere else marks stale. */
	openDraft(spec: DraftSpec, path: readonly number[]): Draft;
	/** The document's bytes, where a row that writes after a wait holds its block. */
	bytes: DocumentBytes;
	/** The caret the menu opens over: where the right-click's press pointed, so a right-click on
	 *  prose acts at the pointer; the event's point when no press opened the menu. */
	placeMenuCaret(x: number, y: number): boolean;
	/** Whether the right button's press landed on the user's selection, which picks the menu. */
	rangeAtContextPress(): boolean;
	/** The editor's selection, which the clipboard rows act on before the browser's. */
	selection: Pick<SelectionState, 'ownsRange' | 'widget' | 'isCustomRendered'>;
	/** Whether the last press was a finger's (`selection/pointer-gesture.ts`), whose long press
	 *  the editor takes over, its toolbar the one menu over the word. */
	finger(): boolean;
	/** A flyout row's insert, as a block of its own below the caret's block: the editor's own
	 *  Markdown, which no paste rewrite reads. */
	insertBelow(markdown: string): Promise<boolean>;
	/** What the clipboard rows cut, copy and paste through. */
	clipboard: MenuClipboard;
	/** The insert rows this editor lists, read fresh per menu. */
	inserts(): readonly InsertRow[];
	/** The plugins this editor lists, whose paste rewrites Replace with clipboard runs. */
	activation: PluginActivation;
	/** The editor's reading, which tells a paragraph of pictures from prose. */
	reading: Reading;
	/** A block menu's writes are stamped with the document it opened over. */
	stamps: DocumentStamps;
	/** Whether Mod+K at the caret would edit something, and doing it: the "Edit link" row. */
	canEditLinkAtCaret(): boolean;
	editLinkAtCaret(): void;
	setMenu(menu: BlockMenuModel | null): void;
	/** The open menu, which a late redraw or close checks is still its own. */
	currentMenu(): BlockMenuModel | null;
	/** The plugins' selection actions, whose rows join the clipboard menu. */
	actions: SelectionActions;
	/** The rows a plugin's block type adds to its block's menu, and the commands they run. */
	blockTypes: Pick<EditorContributions, 'blockActions' | 'blockOf' | 'run' | 'can'>;
	/** The block move a menu row runs on the block at `path`, as Alt+Arrow there would. */
	move: {
		can(path: readonly number[], dir: -1 | 1): boolean;
		run(path: readonly number[], dir: -1 | 1): void;
	};
}

export interface RootMenus {
	onRootContextMenu(event: MouseEvent): void;
	/** Opens the editor's menu with one action's rows at `point`, following `anchorEl` through a
	 *  scroll; the handle reads whether it's still open. */
	openGroup(group: ActionGroup, point: Point, anchorEl: Element, opens: MenuOpening): OpenRows;
}

/** How a menu opens: whether it takes the caret's keys, and who hears the pointer on it. */
export interface MenuOpening {
	takesKeys: boolean;
	pointer?: (inside: boolean) => void;
}

/** What `openRows` hands back. */
export interface OpenRows {
	readonly isOpen: boolean;
	close(): void;
	/** The person asked for the rows after all: they take ArrowUp, ArrowDown and Enter from now on. */
	takeKeys(): void;
}

/** The handle of rows that never opened. */
export const UNOPENED_ROWS: OpenRows = Object.freeze({ isOpen: false, close() {}, takeKeys() {} });

const EDIT_LINK = 'link.edit';

/** A row that runs on its own block, with no context from the pick. */
type TypeRow = BlockContextAction & { run(): void };

const MOVES = [
	{ dir: -1, id: 'block.moveUp', label: 'Move up', icon: 'arrow-up' },
	{ dir: 1, id: 'block.moveDown', label: 'Move down', icon: 'arrow-down' }
] as const;

const isBlockHost = (node: EventTarget): node is HTMLElement =>
	node instanceof HTMLElement && node.matches('.block-host[data-block-path]');

/** The block a right-click opens its menu for, read off the event's path; null where no menu
 *  opens: outside every block, on the host's own content, or on one of the editor's menus. */
export function menuHostOf(
	e: Event,
	isHostChrome: (node: Node | null) => boolean
): HTMLElement | null {
	const target = e.target instanceof Element ? e.target : null;
	if (!target || isHostChrome(target) || target.closest('.md-menu')) return null;
	return e.composedPath().find(isBlockHost) ?? null;
}

export function createRootMenus(deps: RootMenusDeps): RootMenus {
	/** Cut, Copy, the copy rows of a picture the menu is over, then the paste rows. */
	function clipboardEntries(root: HTMLElement, pictureRows: readonly PictureRow[]): MenuEntry[] {
		const selected = holdsSelection(deps.selection, root);
		const entry = ({ action, label, icon }: ClipboardRow, disabled?: boolean): MenuEntry => ({
			id: `clip.${action}`,
			label,
			icon,
			disabled
		});
		return [
			...clipboardRows(['cut', 'copy']).map((row) => entry(row, !selected)),
			...pictureRows.map(({ id, label, icon }) => ({ id, label, icon })),
			...clipboardRows(['paste', 'paste-plain']).map((row) => entry(row))
		];
	}

	function runClipboardRow(id: string): boolean {
		if (!id.startsWith('clip.')) return false;
		void runClipboardAction(id.slice('clip.'.length) as ClipboardAction, deps.clipboard);
		return true;
	}

	/** Shows `build`'s entries, redrawn as late action rows land; `pick` runs the rows that aren't
	 *  actions'. */
	function showMenu(
		point: Point,
		anchor: () => Point,
		groups: readonly ActionGroup[],
		label: string,
		build: (rows: ActionRows) => MenuEntry[],
		pick: (id: string, at: readonly number[] | null) => void,
		block: HeldRange | null,
		{ takesKeys, pointer }: MenuOpening
	): OpenRows {
		let model: BlockMenuModel | null = null;
		const ours = () => model !== null && deps.currentMenu()?.closed === model.closed;
		const close = () => void (ours() && deps.setMenu(null));
		// The stored model stays the one on screen, so late rows and handed-over keys keep each other.
		const show = (change: Partial<BlockMenuModel>) => {
			if (!ours()) return;
			model = { ...model!, ...change };
			deps.setMenu(model);
		};
		const redraw = () => show({ items: build(rows) });
		const rows = deps.actions.rows(groups, redraw, close);
		model = {
			...point,
			anchor,
			items: build(rows),
			label,
			pick: (id) => {
				if (rows.pick(id)) return;
				const at = block?.now()?.start.path ?? null;
				deps.setMenu(null);
				pick(id, at);
			},
			closed: () => {
				rows.closed();
				block?.release();
			},
			pointer,
			takesKeys
		};
		deps.setMenu(model);
		return {
			get isOpen() {
				return ours();
			},
			close,
			takeKeys: () => void (model?.takesKeys || show({ takesKeys: true }))
		};
	}

	function openGroup(
		group: ActionGroup,
		point: Point,
		anchorEl: Element,
		opens: MenuOpening
	): OpenRows {
		return showMenu(
			point,
			anchorOn(anchorEl, point),
			[group],
			group.action.label,
			(rows) => rows.entries(),
			() => {},
			null,
			opens
		);
	}

	/** The rows `node`'s block type adds to its menu, each running its command on that block. */
	function typeRows(node: NodeView, path: readonly number[]): TypeRow[] {
		const { blockActions, blockOf, run, can } = deps.blockTypes;
		const rows = blockActions(node.kind);
		if (rows.length === 0) return [];
		const block = blockOf(node, path);
		return rows.map(({ label, icon, command }, i) => ({
			id: `block-type.${i}`,
			label: label(block),
			icon,
			disabled: !can(command, block),
			run: () => void run(command, block)
		}));
	}

	/** The copy rows of the image a right-click landed on, read before the menu's caret moves;
	 *  none off an image. */
	function imageRowsAt(target: Element): PictureRow[] {
		const widget = target.closest('[data-image-widget]');
		const path = widget && findSurfacePathForElement(widget);
		const node = path && blockNodeAt(deps.getDoc(), path);
		const span = widget && widgetSourceRange(widget);
		const image = node && span && widgetNodeIn(node, span.start, deps.reading);
		if (!widget || !path || !image) return [];
		const range = { start: image.start, end: image.end };
		const picture = copyablePicture(pictureFieldsOf(image), widget.querySelector('img'));
		return pictureCopyRows(picture, async () => {
			const write = deps.clipboard.copyOf(path, range);
			return write && writeClipboardPayload(write);
		});
	}

	const copyOf = (raw: string): ClipboardWrite =>
		wrapCopy()?.block(trimTrailingLineEnding(raw), deps.reading) ?? { text: raw };

	/** A picture block's copy rows in place of its Copy row; none for any other block. */
	function pictureBlockRows(node: NodeView, host: HTMLElement): PictureRow[] | undefined {
		const images = pictureImages(node, deps.reading);
		if (images.length === 0) return undefined;
		// One PNG holds one picture, so several copy as Markdown alone.
		const img = host.querySelector<HTMLImageElement>('[data-image-widget] img');
		const picture = images.length === 1 ? copyablePicture(pictureFieldsOf(images[0]), img) : null;
		return pictureCopyRows(picture, () => copyBlockToClipboard(copyOf(node.raw)));
	}

	/** Move up and Move down for the block at `path`, disabled where nothing would move. */
	function moveRows(path: readonly number[]): TypeRow[] {
		return MOVES.map(({ dir, ...row }) => ({
			...row,
			disabled: !deps.move.can(path, dir),
			run: () => deps.move.run(path, dir)
		}));
	}

	/** The rows of the nearest block from `path` up whose type adds any, under its type's name. */
	function typeFlyout(path: readonly number[]): { entry: MenuEntry; rows: TypeRow[] } | null {
		for (let depth = path.length; depth >= 1; depth--) {
			const at = path.slice(0, depth);
			const node = blockNodeAt(deps.getDoc(), at);
			const rows = node ? typeRows(node, at) : [];
			if (!node || rows.length === 0) continue;
			const { type } = deps.blockTypes.blockOf(node, at);
			const icon = makingOf(type)?.icon ?? 'ellipsis-vertical';
			const children = rows.map(({ id, label, icon, disabled }) => ({ id, label, icon, disabled }));
			return { entry: { id: 'block-type', label: type.label, icon, children }, rows };
		}
		return null;
	}

	/** `withInsert` adds the "Insert block" flyout, whose rows land below the block the caret was
	 *  just placed in, and `withMoves` the move rows; false leaves those out. */
	function openClipboardMenu(
		root: HTMLElement,
		point: Point,
		anchorEl: Element,
		path: readonly number[],
		withInsert: boolean,
		withMoves: boolean,
		pictureRows: readonly PictureRow[]
	): void {
		const rows = deps.inserts();
		const flyout = typeFlyout(path);
		const moves = withMoves ? moveRows(path) : [];
		const leading: MenuEntry[] = [
			...(deps.canEditLinkAtCaret()
				? [{ id: EDIT_LINK, label: 'Edit link', icon: 'link' as const }]
				: []),
			...(flyout ? [flyout.entry] : [])
		];
		const editLink: MenuEntry[] =
			leading.length > 0 ? [...leading, { id: 'sep-edit', label: '', divider: true }] : [];
		const insert: MenuEntry[] = !withInsert
			? []
			: [
					{ id: 'sep', label: '', divider: true },
					{
						id: 'insert',
						label: 'Insert block',
						icon: 'plus',
						children: rows.map(({ id, label, icon }) => ({ id, label, icon }))
					}
				];
		const divided = (entries: MenuEntry[], at: 'before' | 'after'): MenuEntry[] => {
			if (entries.length === 0) return [];
			const divider = { id: `sep-act-${at}`, label: '', divider: true };
			return at === 'before' ? [divider, ...entries] : [...entries, divider];
		};
		const move: MenuEntry[] =
			moves.length === 0
				? []
				: [
						{ id: 'sep-move', label: '', divider: true },
						...moves.map(({ id, label, icon, disabled }) => ({ id, label, icon, disabled }))
					];
		const build = (actions: ActionRows): MenuEntry[] => [
			...divided(actions.entries(true), 'after'),
			...editLink,
			...clipboardEntries(root, pictureRows),
			...divided(actions.entries(false), 'before'),
			...move,
			...insert
		];
		const anchor = anchorOn(anchorEl, point);
		const pick = (id: string, at: readonly number[] | null) => {
			if (id === EDIT_LINK) return deps.editLinkAtCaret();
			if (runClipboardRow(id)) return;
			const picture = pictureRows.find((r) => r.id === id);
			if (picture) return void picture.run();
			// Read again where the block is now; nothing once a write landed inside it.
			const own = at && [...(typeFlyout(at)?.rows ?? []), ...(withMoves ? moveRows(at) : [])];
			const typeRow = own?.find((r) => r.id === id);
			if (typeRow) return void (typeRow.disabled || typeRow.run());
			const row = rows.find((r) => r.id === id);
			if (row && withInsert) void deps.insertBelow(rowMarkdown(row));
		};
		const groups = deps.actions.atSelection();
		showMenu(point, anchor, groups, BLOCK_ACTIONS_LABEL, build, pick, holdBlock(deps.bytes, path), {
			takesKeys: true
		});
	}

	function openBlockActions(point: Point, host: HTMLElement, path: number[], node: NodeView): void {
		const actionsAt = (at: readonly number[], block: NodeView) =>
			blockActionsFor(
				block,
				blockNoun(block, deps.reading),
				typeRows(block, at),
				moveRows(at),
				pictureBlockRows(block, host)
			);
		// A row may write after a slow clipboard read: at its block where its bytes are by then, and
		// nowhere once a write replaced them or a `source` swap outran it.
		const contextFor = (
			at: number[],
			block: NodeView,
			held: HeldRange | null,
			closed: () => boolean
		): BlockActionContext =>
			stampWrites(
				{
					node: block,
					path: at,
					deleteBlock: async () => {
						await deps.blockEdit.deleteBlock(at[0], 'keyless');
					},
					replaceRaw: async (raw: string) => {
						const at = held?.now();
						held?.release();
						return !closed() && !!at && (await deps.blockEdit.replaceRaw(at.anchor.path[0], raw));
					},
					copyOf,
					transformPaste: (pasted) => {
						const clip = wrapCopy()?.paste(pasted, deps.reading) ?? pasted;
						const { grammar } = deps.reading;
						const read = () => readBlocks(clip.text, { grammar, scope: 'document' });
						return rewrittenClip(deps.reading, deps.activation, clip, read);
					},
					lineEnding: documentLineEnding(deps.getDoc())
				},
				deps.stamps.current(),
				deps.stamps
			);
		const shown = holdBlock(deps.bytes, path);
		const items = actionsAt(path, node).map(({ id, label, icon, disabled }) => ({
			id,
			label,
			icon,
			disabled
		}));
		deps.setMenu({
			...point,
			anchor: anchorOn(host, point),
			items,
			label: BLOCK_ACTIONS_LABEL,
			takesKeys: true,
			pick: (id) => {
				const at = shown?.now()?.start.path;
				deps.setMenu(null);
				const block = at && blockNodeAt(deps.getDoc(), at);
				if (!at || !block || block.kind !== node.kind) return;
				const action = actionsAt(at, block).find((a: BlockContextAction) => a.id === id);
				if (!action || action.disabled) return;
				// Opened at the pick, so an edit to the block before the row writes refuses it.
				let closed = false;
				const draft = deps.openDraft({ close: () => (closed = true) }, at);
				const held = holdBlock(deps.bytes, at);
				const run = action.run(contextFor(at, block, held, () => closed));
				void Promise.resolve(run).finally(() => {
					draft.end();
					held?.release();
				});
			},
			closed: () => shown?.release()
		});
	}

	// A right-click on a block opens its own menu; prose and a selection get the clipboard rows,
	// and the margin shows nothing.
	function onRootContextMenu(e: MouseEvent): void {
		const root = deps.editorEl;
		if (e.defaultPrevented || deps.mode === 'reading' || !root) return;
		const target = e.target instanceof Element ? e.target : null;
		if (!target || deps.isHostChrome(target)) return;
		// Cancelled for a finger too, or the phone's own menu shows beside the toolbar.
		e.preventDefault();
		if (deps.finger()) return;
		// Off the event's path, fixed at dispatch: the caret placed for the menu may have shown a
		// widget's source, which takes the target out of the page.
		const host = menuHostOf(e, deps.isHostChrome);
		const path = readBlockPath(host);
		if (!host || !path) return;
		const point = { x: e.clientX, y: e.clientY };
		const pictureRows = imageRowsAt(target);
		const selected = deps.rangeAtContextPress();
		assertInvariant('menu-over-selection', () =>
			checkMenuOverSelection(selected, holdsSelection(deps.selection, root))
		);
		// A nested block (a fence inside a list item) gets the clipboard rows.
		const node = path.length === 1 ? deps.getDoc().children[path[0]] : undefined;
		const prose = !!node && isProseLeaf(node, deps.reading);
		// What Safari selected under the pointer stays for the clipboard rows to act on, as a native
		// right-click's does; anything else, and anything under a block's actions, the caret replaces.
		if (selected || !node || prose) {
			if (!selected && !selectionCoversPoint(deps.selection, root, e.clientX, e.clientY)) {
				deps.placeMenuCaret(e.clientX, e.clientY);
			}
			// A picture held whole sits in one block, which the move rows move; a range has no one block.
			const moves = !selected || deps.selection.widget !== null;
			// Top-level prose is where a sibling block makes sense.
			openClipboardMenu(root, point, host, path, !selected && prose, moves, pictureRows);
			return;
		}
		if (holdsSelection(deps.selection, root)) deps.placeMenuCaret(e.clientX, e.clientY);
		openBlockActions(point, host, path, node);
	}

	return { onRootContextMenu, openGroup };
}
