/**
 * One editor's caret menus and the single session they can hold open. The session is
 * identity only (source name, path, trigger start); the query and the replaced range are re-read
 * from the live leaf after every edit and caret move, so nothing here can address bytes that moved.
 */

import { rendered } from '../rendered';
import { isProseKind } from '../core/inline';
import { resolvedInlineContent } from '../core/inline/inline-cache';
import type { DocumentView, NodeView } from '../core/node-views';
import type { EditorEvents } from '../editor-events';
import type { PresentationMode } from '../presentation-mode';
import type { EditorSelection } from '../selection/primitives';
import type { BlockSpan, HeldPlace } from '../selection/range-bytes';
import { isGridKind } from '../schema/block-kind-descriptor';
import { eventToChord } from '../schema/keybindings';
import { isBlockNode, nodeAt } from '../tree-operations/node-primitives';
import {
	findOpening,
	isProseOffset,
	isUnclosedDestination,
	sessionQuery,
	stepActive,
	typedRunStart,
	type InlineMenuSession
} from './inline-menu-session';
import type { InlineMenuItem, InlineMenuRowProps, InlineMenuSource } from './types';
import type { Reading } from '../schema/reading';
import {
	createMenuPick,
	type CaretMenu,
	type ContributedMenu,
	type MenuRow,
	type PickDraft
} from '../schema/caret-menu';
import type { Editor, PluginError } from '../schema/plugin-unit';
import { byteOfLeaf, leafAtByte } from '../tree-operations/container-offsets';
import type { Measured } from '../tree-operations/top-level-starts';
import type { PluginAsking } from '../schema/plugin-asking';
import type { PluginView } from '../plugin-view';

export interface InlineMenuStateDeps {
	/** Refuses writes while a caret menu's `accepts` or `rows` answers. */
	asking: PluginAsking;
	getDoc: () => DocumentView;
	/** That document with the starts the editor keeps for it. */
	measured: () => Measured;
	getSelection: () => EditorSelection | null;
	getMode: () => PresentationMode;
	events: EditorEvents;
	/** Where a throw from a plugin's menu goes, naming the plugin. */
	report: (error: PluginError) => void;
	/** This instance's id, so two editors on one page never give their lists the same DOM id. */
	editorId: string;
	/** The editor's resolver and grammar, so a trigger inside a construct reads as the render drew it. */
	reading: Reading;
	/** Splice `bytes` over `[start, end)` of the leaf at `path` as one undo entry, caret landing at
	 *  `caretAfter` so the next key goes there; resolves to whether the leaf holds the bytes. */
	commitRange: (
		path: number[],
		start: number,
		end: number,
		bytes: string,
		caretAfter: number
	) => Promise<boolean>;
	/** One undo entry for a pick's removal and the block or command after it; `path` and `offset`
	 *  are where undo puts the caret back when nothing is focused. */
	undoStep: (path: number[], offset: number, run: () => Promise<unknown>) => Promise<void>;
	/** Whether `offset` in the leaf at `path` sits inside an inline widget's shown source, where
	 *  the bytes are a construct being edited and no trigger opens a list. */
	showsSource: (path: readonly number[], leaf: NodeView, offset: number) => boolean;
	/** The scoped editor of a running plugin, which its menu's `rows` reads. */
	editorFor: (plugin: string) => Editor | undefined;
	/** A draft for a plugin's pick watching the trigger and the query, refused once the plugin is
	 *  turned off. */
	pickDraft: (plugin: string, watch: { from: number; to: number }) => PickDraft;
	/** Ends the author's typing burst, so what a pick writes later is its own undo step. */
	endBurst: () => void;
	/** Holds an open session's trigger, so a write before it keeps the list. */
	hold: (span: BlockSpan) => HeldPlace<BlockSpan> | null;
}

export interface InlineMenuState {
	/** True while a list is on screen, which is also while the editor holds the arrow keys, Enter,
	 *  Tab and Escape for it. Reactive. */
	readonly isOpen: boolean;
	/** The open session's raw range and list, or null. Reactive. */
	getOpen(): InlineMenuOpenView | null;
	/** The list element's DOM id, which `aria-controls` names. */
	readonly listboxId: string;
	/** The DOM id of the row a source gave this item id, which `aria-activedescendant` names. */
	optionId(itemId: string): string;
	/** What the editable at `path` must say about the list showing in it, or null when none is.
	 *  The editable renders these itself; nothing writes onto its element. Reactive. */
	comboboxFor(path: readonly number[]): InlineMenuCombobox | null;
	/** What a keystroke does to a list that shows rows, or null for a key the list leaves alone;
	 *  a composing key is the caller's to decline first. */
	listKey(e: KeyboardEvent): InlineMenuListKey | null;
	move(delta: 1 | -1): void;
	setActive(index: number): void;
	/** Take a baseline for the caret's leaf if none is held; the host calls it at beforeinput,
	 *  before the input's bytes exist. */
	primeBaseline(): void;
	/** Commit the active row, or the row at `index`. False with no row to commit. */
	commit(index?: number): boolean;
	close(): void;
	/** Report a failure of the menu named `source` as its plugin's, as its other failures are. */
	reportSourceError(error: unknown, source: string): void;
	/** The caret menus the editor's plugin values contribute, replacing the last list. */
	setMenus(menus: readonly ContributedMenu[]): void;
	/** Types a menu's trigger and `query` at the caret as one undo entry and opens it there; false,
	 *  writing nothing, for an unlisted menu, no prose caret, reading mode or a line break. */
	openMenu(menu: CaretMenu<unknown>, query?: string): boolean;
	dispose(): void;
}

export type InlineMenuListKey = 'down' | 'up' | 'commit';

/** The ids a focused editable points a screen reader at while an inline menu's list shows in it. */
export interface InlineMenuCombobox {
	listboxId: string;
	activeOptionId: string;
}

export interface InlineMenuOpenView {
	source: InlineMenuSource;
	/** The row the caret menu gave for an item. */
	rowOf(item: InlineMenuItem): unknown;
	path: number[];
	start: number;
	end: number;
	query: string;
	items: InlineMenuItem[];
	activeIndex: number;
}

/** An item id as one DOM-id token, since a source may hand out `Meeting notes`. Every escape is
 *  reversible, so two ids a source kept distinct never collide in the page. */
function asIdToken(id: string): string {
	return id.replace(/[^A-Za-z0-9-]/gu, (char) => `_${char.codePointAt(0)!.toString(16)}_`);
}

/** Whether the leaf at `path` sits in a grid container's row, the way a table cell does. */
function isGridCell(doc: DocumentView, path: readonly number[]): boolean {
	if (path.length < 2) return false;
	const parent = nodeAt(doc, path.slice(0, -1));
	return parent !== null && isBlockNode(parent) && isGridKind(parent.kind);
}

export function createInlineMenuState(deps: InlineMenuStateDeps): InlineMenuState {
	const sources = new Map<string, InlineMenuSource>();
	const listboxId = `${deps.editorId}-inline-menu`;
	// A row is named after its own item, not its place in the list, so the row a narrower query
	// leaves active keeps the id the attribute pointing at it already held.
	const optionId = (itemId: string) => `${listboxId}-${asIdToken(itemId)}`;

	let session = $state.raw<InlineMenuSession | null>(null);
	let trigger: HeldPlace<BlockSpan> | null = null;
	/** The open session's path as one string, joined once per session rather than per read. */
	const sessionPathKey = $derived(session === null ? '' : session.path.join());
	let query = $state('');
	let end = $state(0);
	let items = $state.raw<InlineMenuItem[]>([]);
	let activeIndex = $state(0);

	let pendingRead: object | null = null;
	/**
	 * The caret's leaf as the last read saw it. A trigger is the difference from these bytes, so a
	 * caret that merely arrives beside an existing `#` has typed nothing and opens nothing.
	 */
	let seen: { path: string; raw: string } | null = null;
	/** Set once a read has been held back, so the next change a caret cannot explain is adopted. */
	let heldBack = false;
	/** True across a write of this menu's own, whose bytes are not the author's typing. */
	let writing = false;
	let scheduled = false;
	let disposed = false;

	// Kept past `setMenus`: a row's `destroy` can reject after its menu is gone.
	const pluginOfMenu = new Map<string, string>();
	function report(cause: unknown, source: string, doing: string): void {
		deps.report({ plugin: pluginOfMenu.get(source) ?? source, doing, cause });
	}

	/**
	 * The collapsed caret in a prose leaf, with that leaf: the only place a session lives. Never a
	 * table cell, whose line cannot take the blocks a pick may insert.
	 */
	function caretLeaf(): { path: number[]; offset: number; leaf: NodeView } | null {
		const selection = deps.getSelection();
		if (!selection) return null;
		const { anchor, focus } = selection;
		if (anchor.cellCoordinate || focus.cellCoordinate) return null;
		if (anchor.offset !== focus.offset || anchor.path.join() !== focus.path.join()) return null;
		const doc = deps.getDoc();
		const leaf = nodeAt(doc, focus.path);
		if (leaf === null || !isBlockNode(leaf) || !isProseKind(leaf.kind)) return null;
		if (isGridCell(doc, focus.path)) return null;
		return { path: focus.path, offset: focus.offset, leaf };
	}

	function nodeRaw(path: number[]): string {
		const leaf = nodeAt(deps.getDoc(), path);
		return leaf !== null && isBlockNode(leaf) ? leaf.raw : '';
	}

	function close(): void {
		pendingRead = null;
		trigger?.release();
		trigger = null;
		if (session === null) return;
		session = null;
		items = [];
		query = '';
		activeIndex = 0;
	}

	/**
	 * The list with at most one row per id. Two rows under one id are one row to the render, which
	 * keys on it, so the later one is dropped and the source told rather than left to misdraw.
	 */
	function uniqueRows(list: InlineMenuItem[], source: string): InlineMenuItem[] {
		const ids = new Set<string>();
		const kept: InlineMenuItem[] = [];
		for (const row of list) {
			if (ids.has(row.id)) continue;
			ids.add(row.id);
			kept.push(row);
		}
		if (kept.length !== list.length) {
			report(
				new Error(
					`caret menu '${source}' offered rows sharing an id; all but the first of each ` +
						`were dropped`
				),
				source,
				'menu rows'
			);
		}
		return kept;
	}

	function read(source: InlineMenuSource, live: InlineMenuSession): void {
		const thisRead = {};
		pendingRead = thisRead;
		const isCurrent = () => session === live && pendingRead === thisRead;
		const land = (next: InlineMenuItem[]) => {
			if (!isCurrent()) return;
			items = uniqueRows(next, source.name);
			activeIndex = Math.min(activeIndex, Math.max(0, items.length - 1));
		};
		const fail = (error: unknown) => {
			if (!isCurrent()) return;
			report(error, source.name, 'menu rows');
			land([]);
		};
		try {
			const result = source.items({ query });
			// A synchronous list lands in this same turn, so a fast source never paints a frame
			// of the previous query's rows.
			if (Array.isArray(result)) land(result);
			else result.then(land, fail);
		} catch (error) {
			fail(error);
		}
	}

	function evaluate(): void {
		if (disposed) return;
		// An editor nobody registered a menu on pays nothing per keystroke.
		if (sources.size === 0 && session === null) return;
		const caret = deps.getMode() === 'reading' ? null : caretLeaf();
		const previous = seen;
		seen = caret ? { path: caret.path.join(), raw: caret.leaf.raw } : null;

		if (session !== null) {
			const was = session;
			const live = followed();
			// Moved by a write the author didn't make: the caret lands after it, and reads then.
			if (live !== was) return;
			const source = sources.get(live.source);
			if (!caret || !source || caret.path.join() !== sessionPathKey) return close();
			const next = sessionQuery(live, source, caret.leaf.raw, caret.offset);
			if (next === null) return close();
			if (next === query && caret.offset === end) return;
			query = next;
			end = caret.offset;
			activeIndex = 0;
			read(source, live);
			return;
		}

		if (writing || !caret || !previous || previous.path !== caret.path.join()) return;
		const from = typedRunStart(previous.raw, caret.leaf.raw, caret.offset);
		if (from === null) {
			// The bytes and the caret can move separately, so the older snapshot is held one more read;
			// a change the next caret still cannot explain is adopted, so `seen` never goes stale.
			const unexplained = previous.raw !== caret.leaf.raw;
			if (unexplained && !heldBack) seen = previous;
			heldBack = unexplained && !heldBack;
			return;
		}
		heldBack = false;
		const opening = findOpening(sources.values(), caret.leaf.raw, caret.offset, from);
		if (!opening || deps.showsSource(caret.path, caret.leaf, opening.start)) return;
		const inline = resolvedInlineContent(caret.leaf, deps.reading);
		if (!isProseOffset(inline, opening.start, deps.reading.grammar)) return;
		if (isUnclosedDestination(caret.leaf.raw, opening.start)) return;
		begin(opening.source, caret.path, opening.start, caret.offset);
	}

	/** Takes a baseline for a leaf the caret reached with no read in between (a click, Enter onto
	 *  a new line). Never replaces one: mid-burst, the standing baseline predates the trigger. */
	function primeBaseline(): void {
		if (disposed || sources.size === 0 || session !== null || writing) return;
		const caret = deps.getMode() === 'reading' ? null : caretLeaf();
		if (!caret) return;
		const path = caret.path.join();
		if (seen?.path !== path) seen = { path, raw: caret.leaf.raw };
	}

	/** After a write of this menu's own: those bytes are not the author's typing. */
	function resnap(): void {
		const caret = caretLeaf();
		seen = caret ? { path: caret.path.join(), raw: caret.leaf.raw } : null;
	}

	function begin(source: InlineMenuSource, path: number[], start: number, caret: number): void {
		const typedQuery = sessionQuery(
			{ source: source.name, path, start, triggerLength: source.trigger.length },
			source,
			nodeRaw(path),
			caret
		);
		// `open()` may have written a query the source declines: that session is over already.
		if (typedQuery === null) return;
		const live: InlineMenuSession = {
			source: source.name,
			path: [...path],
			start,
			triggerLength: source.trigger.length
		};
		session = live;
		trigger = deps.hold({ path: live.path, start, end: start + live.triggerLength });
		// A burst can carry the query's first bytes in with the trigger.
		query = typedQuery;
		end = caret;
		activeIndex = 0;
		items = [];
		read(source, live);
	}

	// Evaluated a render later, so an edit and its selectionchange are one read. The baseline is
	// taken now, since one event can carry a caret's arrival in a new leaf and its first bytes.
	function schedule(): void {
		if (disposed || (sources.size === 0 && session === null)) return;
		primeBaseline();
		if (scheduled) return;
		scheduled = true;
		void rendered().then(() => {
			scheduled = false;
			evaluate();
		});
	}

	const unsubscribeEdit = deps.events.on('edit', schedule);
	const unsubscribeSelection = deps.events.on('selectionChange', schedule);
	const unsubscribeMode = deps.events.on('presentationModeChange', schedule);

	/** The open session where its trigger is now, with the query's end moved as far; closed, and
	 *  null, once a write landed on the trigger. */
	function followed(): InlineMenuSession | null {
		const live = session;
		const at = trigger?.now();
		if (!live || !trigger) return live;
		if (!at) {
			close();
			return null;
		}
		if (at.start === live.start && at.path.join() === sessionPathKey) return live;
		if (at.path.join() === sessionPathKey) end += at.start - live.start;
		session = { ...live, path: at.path, start: at.start };
		// The list a read hands back lands only on the session that asked.
		const source = sources.get(live.source);
		if (source) read(source, session);
		return session;
	}

	async function commitItem(item: InlineMenuItem): Promise<void> {
		const live = followed();
		const contributed = live && menus.get(live.source);
		if (live && contributed) await pickFromMenu(live, item, contributed);
	}

	function open(name: string, query = ''): boolean {
		const source = sources.get(name);
		const typed = source ? source.trigger + query : '';
		if (!source || deps.getMode() === 'reading' || /[\r\n]/.test(typed)) return false;
		const caret = caretLeaf();
		if (!caret) return false;
		close();
		const start = caret.offset;
		const caretAfter = start + typed.length;
		void (async () => {
			writing = true;
			try {
				if (!(await deps.commitRange(caret.path, start, start, typed, caretAfter))) return;
			} catch (error) {
				report(error, name, 'open menu');
				return;
			} finally {
				writing = false;
				resnap();
			}
			if (disposed || !sources.has(name)) return;
			begin(source, caret.path, start, caretAfter);
		})();
		return true;
	}

	// ── Caret menus from plugin values ─────────────────────────────────────

	const menus = new Map<string, ContributedMenu>();
	const rowOfItem = new WeakMap<InlineMenuItem, unknown>();

	function setMenus(list: readonly ContributedMenu[]): void {
		for (const name of menus.keys()) {
			sources.delete(name);
			if (session?.source === name) close();
		}
		menus.clear();
		if (sources.size === 0) {
			seen = null;
			heldBack = false;
		}
		const counts = new Map<string, number>();
		for (const entry of list) {
			// A plugin's first menu goes by the plugin's name, which the list's element carries.
			const n = counts.get(entry.plugin) ?? 0;
			counts.set(entry.plugin, n + 1);
			const name = n === 0 ? entry.plugin : `${entry.plugin}:${n}`;
			menus.set(name, entry);
			pluginOfMenu.set(name, entry.plugin);
			sources.set(name, menuSource(name, entry));
		}
	}

	function menuSource(name: string, { plugin, menu }: ContributedMenu): InlineMenuSource {
		const withEditor = (read: (editor: Editor) => boolean) => {
			const editor = deps.editorFor(plugin);
			return editor !== undefined && read(editor);
		};
		const toItems = (rows: readonly unknown[]) =>
			rows.map((row, i) => {
				const { id, label = '', detail, icon } = (row ?? {}) as Partial<MenuRow>;
				const key = id ?? (label || String(i));
				const item: InlineMenuItem = { id: key, label, detail, icon };
				rowOfItem.set(item, row);
				return item;
			});
		return {
			name,
			trigger: menu.trigger,
			opensAt: OPENS_AT[menu.where ?? 'word-start'],
			label: menu.label,
			accepts:
				menu.accepts &&
				((query) =>
					withEditor((editor) => deps.asking.asking(() => menu.accepts!(query, { editor })))),
			items({ query }) {
				const editor = deps.editorFor(plugin);
				if (!editor) return [];
				const rows = deps.asking.asking(() => menu.rows(query, { editor }));
				return Array.isArray(rows) ? toItems(rows) : Promise.resolve(rows).then(toItems);
			},
			// The list hands every row view the item's `row` beside it, which is what a menu's view reads.
			row: menu.view as PluginView<InlineMenuRowProps> | undefined
		};
	}

	async function pickFromMenu(
		live: InlineMenuSession,
		item: InlineMenuItem,
		{ plugin, menu }: ContributedMenu
	): Promise<void> {
		const laid = deps.measured();
		const raw = nodeRaw(live.path);
		const from = byteOfLeaf(laid, live.path, live.start);
		const to = byteOfLeaf(laid, live.path, end);
		const pickedQuery = query;
		close();
		deps.endBurst();
		if (from === null || to === null) return;
		const pick = createMenuPick({
			draft: deps.pickDraft(plugin, { from, to }),
			trigger: raw.slice(live.start, live.start + live.triggerLength),
			query: pickedQuery,
			range: { from, to },
			removeQuery: (at) => removeQuery(at, raw.slice(live.start, end)),
			editor: () => deps.editorFor(plugin),
			undoStep: (run) => deps.undoStep(live.path, live.start, run)
		});
		try {
			await menu.pick(rowOfItem.get(item), pick);
		} catch (error) {
			report(error, live.source, 'menu pick');
		} finally {
			pick.end();
		}
	}

	/** Takes `typed` out of the leaf it starts in at byte `at`, landing the caret where it was. */
	async function removeQuery(at: number | null, typed: string) {
		const leaf = at === null ? null : leafAtByte(deps.measured(), at);
		const raw = leaf ? nodeRaw(leaf.path) : '';
		const end = leaf ? leaf.offset + typed.length : 0;
		if (!leaf || raw.slice(leaf.offset, end) !== typed) return false;
		writing = true;
		try {
			return await deps.commitRange(leaf.path, leaf.offset, end, '', leaf.offset);
		} finally {
			writing = false;
			resnap();
		}
	}

	function openMenu(menu: CaretMenu<unknown>, typed?: string): boolean {
		for (const [name, entry] of menus) if (entry.menu === menu) return open(name, typed);
		return false;
	}

	return {
		get isOpen() {
			return session !== null && items.length > 0;
		},
		listboxId,
		optionId,
		listKey(e) {
			// An empty list holds no key: Enter after `#zzz` is the author's own Enter.
			if (session === null || items.length === 0 || !sources.has(session.source)) return null;
			// The bare key alone: a chorded arrow (Shift to extend, Mod to jump) stays the document's.
			const chord = eventToChord(e);
			if (chord === 'ArrowDown') return 'down';
			if (chord === 'ArrowUp') return 'up';
			return chord === 'Enter' || chord === 'Tab' ? 'commit' : null;
		},
		comboboxFor(path) {
			if (session === null || items.length === 0) return null;
			if (sessionPathKey !== path.join()) return null;
			return { listboxId, activeOptionId: optionId(items[activeIndex].id) };
		},
		getOpen() {
			if (session === null) return null;
			const source = sources.get(session.source);
			if (!source) return null;
			return {
				source,
				rowOf: (item) => rowOfItem.get(item),
				path: session.path,
				start: session.start,
				end,
				query,
				items,
				activeIndex
			};
		},
		move(delta) {
			activeIndex = stepActive(activeIndex, delta, items.length);
		},
		setActive(index) {
			if (index >= 0 && index < items.length) activeIndex = index;
		},
		commit(index?: number) {
			// Enter can beat the last keystroke's read, and even its deferred edit event; read the
			// leaf now so the pick replaces the query it holds, not the one last read.
			evaluate();
			const item = items[index ?? activeIndex];
			if (!item) return false;
			void commitItem(item);
			return true;
		},
		close,
		reportSourceError: (error, source) => report(error, source, 'menu row'),
		setMenus,
		openMenu,
		primeBaseline,
		dispose() {
			disposed = true;
			close();
			sources.clear();
			unsubscribeEdit();
			unsubscribeSelection();
			unsubscribeMode();
		}
	};
}

// ── Internal ─────────────────────────────────────────────────────────────────

const OPENS_AT: Record<NonNullable<CaretMenu<unknown>['where']>, InlineMenuSource['opensAt']> = {
	'word-start': (raw, pos) => pos === 0 || /\s/.test(raw[pos - 1]),
	'line-start': (raw, pos) => pos === 0 || raw[pos - 1] === '\n',
	anywhere: undefined
};
