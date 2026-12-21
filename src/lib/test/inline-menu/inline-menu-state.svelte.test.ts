import { describe, expect, it, vi } from 'vitest';
import { rendered } from '#lib/rendered.js';
import { parse } from '#lib/core/parser.js';
import type { DocumentView } from '#lib/core/node-views.js';
import { createEditorEvents, type EditEvent } from '#lib/editor-events.js';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { createInlineMenuState } from '#lib/inline-menu/inline-menu-state.svelte.js';
import { menu as caretMenu, type CaretMenu, type MenuRow } from '#lib/schema/caret-menu.js';
import type { Editor } from '#lib/schema/plugin-unit.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { definePlugin, inline } from '#lib/plugin.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import { fixtureReading } from '../harness/fixture-grammar';
import { idleDraftRegistry } from '../harness/drafts';
import { createPluginAsking } from '#lib/schema/plugin-asking.js';
import { standingHold } from '#lib/test/harness/held-range-input.js';

// `%%…%%` takes its bytes ahead of any code span inside it, in an editor that lists the plugin.
const masker = definePlugin({
	name: 'masker',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		inlines: [
			inline({
				name: 'masked',
				label: 'Masked',
				prefix: '%%',
				match: /%%[^%]*%%/,
				read: () => ({}),
				sample: '%%a%%',
				class: 'masked'
			})
		]
	})
});
const MASKED = '%%a `b` c%%';
const maskerListed = fixtureReading({
	grammar: listGrammar([masker], ({ cause }) => {
		throw cause;
	}).grammar
});
const toR = (label: string) => (label === 'r#' ? { url: 'x' } : undefined);

const row = (id: string, label = id): MenuRow => ({ id, label });

/** What each pick was handed: its row, and the trigger and query it would replace. */
interface Picked {
	row: unknown;
	trigger: string;
	query: string;
	range: { from: number; to: number };
}

const typedEdit = (path: number[]): EditEvent => ({ op: 'input', path, timestamp: 0 }) as EditEvent;

/** Blocks whose bytes and caret the test moves by hand, the way a keystroke would. `writeFails`
 *  makes the range splice throw; `writeDeclines` makes it write nothing, as reading mode does. */
function harness(
	initial: string,
	{ arrive = true, writeFails = false, writeDeclines = false, reading = fixtureReading() } = {}
) {
	let doc = parse(initial) as unknown as DocumentView;
	let block = 0;
	let caret: number | null = initial.length;
	let mode: PresentationMode = 'source';
	const events = createEditorEvents();
	const errors: unknown[] = [];
	const landed: number[] = [];
	/** Each range splice, one undo entry apiece. */
	const commits: string[] = [];
	const picks: Picked[] = [];

	/** Put `raw` in one block, reparsing the document the way an edit there would. */
	function write(index: number, raw: string): void {
		const raws = doc.children.map((child, i) => (i === index ? raw : child.raw));
		doc = parse(raws.join('\n')) as unknown as DocumentView;
	}

	const menu = createInlineMenuState({
		asking: createPluginAsking(),
		getDoc: () => doc,
		measured: () => measured(doc),
		getSelection: () =>
			caret === null
				? null
				: { anchor: { path: [block], offset: caret }, focus: { path: [block], offset: caret } },
		getMode: () => mode,
		showsSource: () => false,
		editorFor: () => ({}) as Editor,
		pickDraft: () => idleDraftRegistry().edit(),
		hold: standingHold,
		endBurst: () => {},
		events,
		report: (error) => errors.push(error.cause),
		editorId: 'editor-test',
		reading,
		// A pick's write raises the same events a keystroke does, so the read they schedule is
		// the one the state has to hold off; the caret then lands where the commit says.
		commitRange: async (path, start, end, bytes, caretAfter) => {
			if (writeFails) throw new Error('write refused');
			if (writeDeclines) return false;
			commits.push(bytes);
			const raw = doc.children[path[0]].raw;
			write(path[0], raw.slice(0, start) + bytes + raw.slice(end));
			events.emit('edit', typedEdit(path));
			await rendered();
			caret = caretAfter;
			landed.push(caretAfter);
			events.emit('selectionChange', null);
			await rendered();
			return true;
		},
		undoStep: async (_path, _offset, run) => void (await run())
	});

	// The caret arriving in the block is the editor's first news of it, as a click's would be. It
	// waits for the first gesture, so the test's menu is listed by then, as a plugin's is.
	let arrived = !arrive;
	async function settle(): Promise<void> {
		if (!arrived) {
			arrived = true;
			events.emit('selectionChange', null);
		}
		await rendered();
	}

	return {
		menu,
		errors,
		landed,
		commits,
		picks,
		/** Lists `menus` as one plugin each, named as the menu is labelled, lowercased. */
		list(...menus: CaretMenu<MenuRow>[]) {
			for (const m of menus) {
				const pick = m.pick;
				m.pick = (picked, at) => {
					const { trigger, query, range } = at;
					picks.push({ row: picked, trigger, query, range });
					return pick(picked, at);
				};
			}
			menu.setMenus(
				menus.map((m) => ({ plugin: m.label.toLowerCase(), menu: m as CaretMenu<unknown> }))
			);
		},
		raw: (index = 0) => doc.children[index].raw,
		setMode: (next: PresentationMode) => (mode = next),
		/** Type at the caret, one keystroke per character: the byte lands, then its `edit`. */
		async type(text: string) {
			await settle();
			for (const ch of text) {
				const raw = doc.children[block]?.raw ?? '';
				const at = caret ?? raw.length;
				write(block, raw.slice(0, at) + ch + raw.slice(at));
				caret = at + 1;
				events.emit('edit', typedEdit([block]));
				await rendered();
			}
		},
		/** Keys whose bytes have landed but whose read has not run: the `edit` is out and its read
		 *  waits a render, or the `edit` itself is still deferred. */
		typeUnread(text: string, { notified = true } = {}) {
			const raw = doc.children[block]?.raw ?? '';
			const at = caret ?? raw.length;
			write(block, raw.slice(0, at) + text + raw.slice(at));
			caret = at + text.length;
			if (notified) events.emit('edit', typedEdit([block]));
		},
		/** A burst the editor reports as a single change: fast typing, an IME commit. */
		async burst(text: string) {
			await settle();
			const raw = doc.children[block]?.raw ?? '';
			const at = caret ?? raw.length;
			write(block, raw.slice(0, at) + text + raw.slice(at));
			caret = at + text.length;
			events.emit('edit', typedEdit([block]));
			await rendered();
		},
		/** The caret reaches a block no read has seen and its first byte lands in the same read:
		 *  the line Enter just made, typed on before the split's own change is read. */
		async arriveAndType(index: number, text: string) {
			await settle();
			block = index;
			caret = 0;
			events.emit('edit', typedEdit([index]));
			write(index, text + doc.children[index].raw);
			caret = text.length;
			events.emit('edit', typedEdit([index]));
			await rendered();
		},
		/** The bytes land a read ahead of the caret that typed them. */
		async typeWithLateCaret(text: string) {
			await settle();
			const raw = doc.children[block].raw;
			const at = caret ?? raw.length;
			write(block, raw.slice(0, at) + text + raw.slice(at));
			events.emit('edit', typedEdit([block]));
			await rendered();
			caret = at + text.length;
			events.emit('selectionChange', null);
			await rendered();
		},
		/** Bytes changing under a caret that does not follow them: an undo, a remote rewrite. */
		async rewrite(raw: string) {
			await settle();
			write(block, raw);
			events.emit('edit', typedEdit([block]));
			await rendered();
		},
		/** A write that is not typing lands its bytes and its caret as one change: a pick's draft. */
		async land(raw: string, offset: number) {
			write(block, raw);
			caret = offset;
			events.emit('edit', typedEdit([block]));
			await rendered();
			events.emit('selectionChange', null);
			await rendered();
		},
		/** Move the caret with no edit: an arrow key, a click. */
		async moveTo(offset: number | null) {
			arrived = true;
			caret = offset;
			events.emit('selectionChange', null);
			await rendered();
		}
	};
}

const tags = (over: Partial<CaretMenu<MenuRow>> = {}): CaretMenu<MenuRow> =>
	caretMenu<MenuRow>({
		label: 'Tags',
		trigger: '#',
		accepts: (query) => /^\w*$/.test(query),
		rows: (query) =>
			['work', 'world', 'home'].filter((t) => t.startsWith(query)).map((t) => row(t)),
		pick: () => {},
		...over
	});

describe('a typed trigger opens its menu', () => {
	it('opens on the trigger and narrows as the query grows', async () => {
		const h = harness('see ');
		h.list(tags());

		await h.type('#');
		expect(h.menu.getOpen()).toMatchObject({ start: 4, end: 5, query: '' });
		expect(h.menu.getOpen()!.items.map((i) => i.id)).toEqual(['work', 'world', 'home']);
		expect(h.menu.isOpen).toBe(true);

		await h.type('wo');
		expect(h.menu.getOpen()).toMatchObject({ start: 4, end: 7, query: 'wo' });
		expect(h.menu.getOpen()!.items.map((i) => i.id)).toEqual(['work', 'world']);
	});

	it('opens on a burst that carries the query in with the trigger', async () => {
		const h = harness('see ');
		h.list(tags());
		await h.burst('#wo');
		expect(h.menu.getOpen()).toMatchObject({ start: 4, end: 7, query: 'wo' });
		expect(h.menu.getOpen()!.items.map((i) => i.id)).toEqual(['work', 'world']);
	});

	it('opens when the caret catches up with its bytes a read late', async () => {
		const h = harness('see ');
		h.list(tags());
		await h.typeWithLateCaret('#');
		expect(h.menu.getOpen()).toMatchObject({ start: 4, end: 5, query: '' });
	});

	it('adopts a change no caret explains, so later typing still opens', async () => {
		const h = harness('see ');
		h.list(tags());
		await h.rewrite('well, see ');
		// Held back once, adopted on the next read, whatever prompts it.
		await h.moveTo(10);
		await h.type('#');
		expect(h.menu.getOpen()).toMatchObject({ start: 10 });
	});

	it('opens on the first keystroke in a leaf no read had seen, given the baseline taken before it', async () => {
		// No arrival read: the state has never looked at this leaf.
		const h = harness('see ', { arrive: false });
		h.list(tags());
		h.menu.primeBaseline();
		await h.burst('#');
		expect(h.menu.getOpen()).toMatchObject({ start: 4, query: '' });

		const unprimed = harness('see ', { arrive: false });
		unprimed.list(tags());
		await unprimed.burst('#');
		expect(unprimed.menu.getOpen()).toBeNull();
	});

	// Miss-analysis: no test let a new leaf's arrival and first byte land as one change.
	it('opens where a new leaf’s arrival and its first byte are one read', async () => {
		const h = harness('see\n\n\n');
		h.list(tags());
		await h.moveTo(3);

		await h.arriveAndType(1, '#');
		expect(h.menu.getOpen()).toMatchObject({ path: [1], start: 0, query: '' });
	});

	it('never advances a standing baseline at keydown, which a burst depends on', async () => {
		const h = harness('see ');
		h.list(tags());
		await h.moveTo(4);
		// keydown `#`, its byte, keydown `w`, its byte: two keypresses, one reported change.
		h.menu.primeBaseline();
		h.menu.primeBaseline();
		await h.burst('#w');
		expect(h.menu.getOpen()).toMatchObject({ start: 4, query: 'w' });
	});

	it('does not open for a caret that merely arrives beside an existing trigger', async () => {
		const h = harness('see #');
		h.list(tags());
		await h.moveTo(5);
		expect(h.menu.getOpen()).toBeNull();
	});

	it('does not open where the menu declines the position', async () => {
		const h = harness('C');
		h.list(tags());
		await h.type('#');
		expect(h.menu.getOpen()).toBeNull();
	});

	it('does not open inside inline code, where the trigger is not syntax', async () => {
		const h = harness('`a b`');
		h.list(tags());
		await h.moveTo(3);
		await h.type('#');
		expect(h.raw()).toBe('`a #b`');
		expect(h.menu.getOpen()).toBeNull();
	});

	it('does not open in a link destination the author is still typing', async () => {
		// `see [text](` is plain text until the `)` lands, so the inline tree holds no link here.
		const h = harness('see [text](');
		h.list(tags({ where: 'anywhere' }));
		await h.type('#');
		expect(h.raw()).toBe('see [text](#');
		expect(h.menu.getOpen()).toBeNull();
	});

	// Miss-analysis: no harness handed the menu an editor's ref, so the prose check ran without one.
	it.each([
		['a resolved reference link’s label', '[t][r]', 5, fixtureReading({ resolver: toR }), false],
		['an unresolved reference link’s label', '[t][r]', 5, fixtureReading(), true],
		['a code span inside an unlisted plugin’s construct', MASKED, 6, fixtureReading(), false],
		['the same code span where the plugin is listed', MASKED, 6, maskerListed, true]
	])('reads the editor’s ref for %s', async (_, source, at, reading, opens) => {
		const h = harness(source, { reading });
		h.list(tags({ where: 'anywhere' }));
		await h.moveTo(at);
		await h.type('#');
		expect(h.raw()).toBe(source.slice(0, at) + '#' + source.slice(at));
		expect(h.menu.getOpen() !== null).toBe(opens);
	});

	it('does not open in reading mode', async () => {
		const h = harness('a ');
		h.list(tags());
		h.setMode('reading');
		await h.type('#');
		expect(h.menu.getOpen()).toBeNull();
	});
});

describe('an open session follows the caret', () => {
	it('closes on a query the menu does not accept, and leaves the bytes', async () => {
		const h = harness('a ');
		h.list(tags());
		await h.type('#wo');
		expect(h.menu.getOpen()).not.toBeNull();
		await h.type(' ');
		expect(h.menu.getOpen()).toBeNull();
		expect(h.raw()).toBe('a #wo ');
	});

	it('closes when the caret leaves the query, and when the selection is lost', async () => {
		const h = harness('ab ');
		h.list(tags());
		await h.type('#wo');
		expect(h.menu.getOpen()).not.toBeNull();
		await h.moveTo(1);
		expect(h.menu.getOpen()).toBeNull();

		await h.moveTo(6);
		await h.type('r');
		// Dismissed for this trigger: more typing after it reopens nothing.
		expect(h.menu.getOpen()).toBeNull();
	});

	it('holds no keys over an empty list, while the session stays alive', async () => {
		const h = harness('a ');
		h.list(tags());
		await h.type('#z');
		expect(h.menu.getOpen()).toMatchObject({ query: 'z', items: [] });
		expect(h.menu.isOpen).toBe(false);
		expect(h.menu.commit()).toBe(false);
	});

	it('closes when its plugin is turned off', async () => {
		const h = harness('a ');
		h.list(tags());
		await h.type('#');
		h.menu.setMenus([]);
		expect(h.menu.getOpen()).toBeNull();
	});
});

describe('the list a menu lands', () => {
	// Miss-analysis: every test menu gave unique ids, so no list held two rows under one id.
	it('keeps the first of two rows sharing an id, and reports the menu', async () => {
		const h = harness('a ');
		h.list(tags({ rows: () => [row('one', '#one'), row('one', '#uno'), row('two', '#two')] }));
		await h.type('#');

		expect(h.menu.getOpen()!.items.map((i) => i.label)).toEqual(['#one', '#two']);
		await vi.waitFor(() => expect(h.errors).toHaveLength(1));
		expect(String(h.errors[0])).toMatch(/tags/);
	});
});

describe('what the editable says about the list', () => {
	it('names the active row by that row’s own id, so a narrowing list renames it', async () => {
		const h = harness('see ');
		h.list(tags());

		await h.type('#');
		const first = h.menu.comboboxFor([0])!.activeOptionId;
		expect(first).toContain('work');

		await h.type('h');
		expect(h.menu.getOpen()!.items.map((i) => i.id)).toEqual(['home']);
		expect(h.menu.comboboxFor([0])!.activeOptionId).toContain('home');
		expect(h.menu.comboboxFor([0])!.activeOptionId).not.toBe(first);
	});

	it('takes a row id a menu spells with a space and gives back one token', async () => {
		const h = harness('see ');
		h.list(tags({ rows: () => [row('Meeting notes')] }));

		await h.type('#');
		const id = h.menu.comboboxFor([0])!.activeOptionId;
		expect(id).not.toMatch(/\s/);
		expect(id).toBe(h.menu.optionId('Meeting notes'));
	});

	it('says nothing about a block the list is not open in, or about an empty list', async () => {
		const h = harness('see ');
		h.list(tags());

		await h.type('#');
		expect(h.menu.comboboxFor([0])).not.toBeNull();
		expect(h.menu.comboboxFor([1])).toBeNull();

		await h.type('zz');
		expect(h.menu.comboboxFor([0])).toBeNull();
	});
});

describe('navigation and commit', () => {
	it('steps the active row with wrap, and resets it when the query moves', async () => {
		const h = harness('a ');
		h.list(tags());
		await h.type('#');
		h.menu.move(-1);
		expect(h.menu.getOpen()!.activeIndex).toBe(2);
		h.menu.move(1);
		expect(h.menu.getOpen()!.activeIndex).toBe(0);
		h.menu.move(1);
		await h.type('w');
		expect(h.menu.getOpen()!.activeIndex).toBe(0);
	});

	it('hands the pick the active row, the trigger and the query, and closes', async () => {
		const h = harness('see ');
		h.list(tags());
		await h.type('#wo');
		h.menu.move(1);

		expect(h.menu.commit()).toBe(true);
		await vi.waitFor(() => expect(h.picks).toHaveLength(1));
		expect(h.picks[0]).toEqual({
			row: row('world'),
			trigger: '#',
			query: 'wo',
			range: { from: 4, to: 7 }
		});
		expect(h.menu.getOpen()).toBeNull();
	});

	// Miss-analysis: every pick here came after the last key's read had run, never ahead of it.
	it.each([
		['its read is pending', true],
		['its edit is still deferred', false]
	])(
		'hands the pick the whole typed query when it comes before the last key: %s',
		async (_, notified) => {
			const h = harness('see ');
			h.list(tags());
			await h.type('#wo');
			h.typeUnread('r', { notified });

			expect(h.menu.commit()).toBe(true);
			await vi.waitFor(() => expect(h.picks).toHaveLength(1));
			expect(h.picks[0]).toMatchObject({ query: 'wor', range: { from: 4, to: 8 } });
		}
	);

	it('does not reopen on the pick’s write, even where the write ends in the trigger', async () => {
		const h = harness('see ');
		h.list(tags());
		await h.type('#wo');
		h.menu.commit();
		await vi.waitFor(() => expect(h.picks).toHaveLength(1));
		await h.land('see a b #', 9);
		await h.type('w');
		expect(h.menu.getOpen()).toBeNull();
	});

	it('reports a pick that throws, and leaves the typed bytes alone', async () => {
		const h = harness('see ');
		h.list(
			tags({
				pick: () => {
					throw new Error('pick refused');
				}
			})
		);
		await h.type('#wo');

		expect(h.menu.commit()).toBe(true);
		await vi.waitFor(() => expect(h.errors).toHaveLength(1));
		expect(String(h.errors[0])).toMatch(/pick refused/);
		expect(h.raw()).toBe('see #wo');
	});
});

describe('asynchronous menus', () => {
	it('drops a slow answer a later keystroke superseded', async () => {
		const pending: { query: string; resolve: (rows: MenuRow[]) => void }[] = [];
		const h = harness('a ');
		h.list(tags({ rows: (query) => new Promise((resolve) => pending.push({ query, resolve })) }));
		await h.type('#');
		await h.type('w');
		expect(pending.map((p) => p.query)).toEqual(['', 'w']);

		pending[1].resolve([row('work')]);
		await rendered();
		pending[0].resolve([row('stale')]);
		await rendered();
		expect(h.menu.getOpen()!.items.map((i) => i.id)).toEqual(['work']);
	});

	it('reads a rejected list as empty and reports it', async () => {
		const h = harness('a ');
		h.list(tags({ rows: () => Promise.reject(new Error('index offline')) }));
		await h.type('#');
		await vi.waitFor(() => expect(h.errors).toHaveLength(1));
		expect(h.menu.getOpen()).toMatchObject({ items: [] });
	});

	it('reports rows that throw', async () => {
		const h = harness('a ');
		h.list(
			tags({
				rows: () => {
					throw new Error('boom');
				}
			})
		);
		await h.type('#');
		expect(h.errors).toHaveLength(1);
	});
});

describe('opening by value, a shortcut or a button', () => {
	it('types the trigger at the caret and opens there, position rule or not', async () => {
		const h = harness('mid');
		const menu = tags();
		h.list(menu);
		expect(h.menu.openMenu(menu)).toBe(true);
		await vi.waitFor(() => expect(h.menu.getOpen()).not.toBeNull());
		expect(h.raw()).toBe('mid#');
		expect(h.menu.getOpen()).toMatchObject({ start: 3, end: 4, query: '' });
	});

	// Miss-analysis: no test let the trigger write from `open` fail, only a menu that throws.
	it('reports a failed trigger write, and opens nothing', async () => {
		const h = harness('mid', { writeFails: true });
		const menu = tags();
		h.list(menu);

		expect(h.menu.openMenu(menu)).toBe(true);
		await vi.waitFor(() => expect(h.errors).toHaveLength(1));
		expect(String(h.errors[0])).toMatch(/write refused/);
		expect(h.menu.getOpen()).toBeNull();
	});

	it('types a given query after the trigger in the same write, and opens over it', async () => {
		const h = harness('see ');
		const writes: string[] = [];
		const menu = tags({ rows: (query) => (writes.push(query), [row(query)]) });
		h.list(menu);
		expect(h.menu.openMenu(menu, 'wo')).toBe(true);
		await vi.waitFor(() => expect(h.menu.getOpen()).not.toBeNull());
		expect(h.raw()).toBe('see #wo');
		expect(h.commits).toEqual(['#wo']);
		expect(h.landed).toEqual([7]);
		expect(h.menu.getOpen()).toMatchObject({ start: 4, end: 7, query: 'wo' });
		expect(writes).toEqual(['wo']);
	});

	it('writes a query the menu does not accept, and opens nothing over it', async () => {
		const h = harness('see ');
		const menu = tags();
		h.list(menu);
		expect(h.menu.openMenu(menu, 'two words')).toBe(true);
		await vi.waitFor(() => expect(h.raw()).toBe('see #two words'));
		expect(h.menu.getOpen()).toBeNull();
	});

	it('refuses a query holding a line break, writing nothing', () => {
		const h = harness('see ');
		const menu = tags();
		h.list(menu);
		expect(h.menu.openMenu(menu, 'a\nb')).toBe(false);
		expect(h.raw()).toBe('see ');
	});

	it('declines a menu the editor does not list, reading mode, and a lost caret, writing nothing', async () => {
		const h = harness('x');
		const menu = tags();
		h.list(menu);
		expect(h.menu.openMenu(tags())).toBe(false);
		h.setMode('reading');
		expect(h.menu.openMenu(menu)).toBe(false);
		h.setMode('source');
		await h.moveTo(null);
		expect(h.menu.openMenu(menu)).toBe(false);
		expect(h.raw()).toBe('x');
	});
});

describe('the menu list', () => {
	// Miss-analysis: every test listed its menu first, so `seen` never outlived one.
	it('starts a menu listed again from a fresh baseline', async () => {
		const h = harness('see ');
		h.list(tags());
		await h.type('a');
		h.menu.setMenus([]);
		// Typed while no menu was listening, so the `#` here is text, not a trigger.
		await h.type(' #x');
		h.list(tags({ label: 'Tags2' }));
		await h.type('y');
		expect(h.menu.getOpen()).toBeNull();

		await h.type(' #');
		expect(h.menu.getOpen()).toMatchObject({ start: 10, query: '' });
	});
});

// Miss-analysis: no test, unit or e2e, typed a trigger in a table cell.
describe('a table cell', () => {
	const CELL = [0, 1, 1];

	/** A caret in the empty cell of a two-row table, typed into a byte at a time. */
	function cellHarness() {
		const doc = parse('| a | b |\n| --- | --- |\n| c |  |\n') as unknown as DocumentView;
		const cell = doc.children[0].children![1].children![1] as { raw: string };
		let caret = 0;
		const commits: string[] = [];
		const events = createEditorEvents();
		const menu = createInlineMenuState({
			asking: createPluginAsking(),
			getDoc: () => doc,
			measured: () => measured(doc),
			getSelection: () => ({
				anchor: { path: CELL, offset: caret },
				focus: { path: CELL, offset: caret }
			}),
			getMode: () => 'source',
			showsSource: () => false,
			editorFor: () => ({}) as Editor,
			pickDraft: () => idleDraftRegistry().edit(),
			hold: standingHold,
			endBurst: () => {},
			events,
			report: () => {},
			editorId: 'editor-cell',
			reading: fixtureReading(),
			commitRange: async (_path, _start, _end, bytes) => {
				commits.push(bytes);
				return true;
			},
			undoStep: async (_path, _offset, run) => void (await run())
		});
		const listed = tags();
		menu.setMenus([{ plugin: 'tags', menu: listed as CaretMenu<unknown> }]);
		return {
			menu,
			listed,
			commits,
			async type(text: string) {
				events.emit('selectionChange', null);
				await rendered();
				for (const ch of text) {
					cell.raw = cell.raw.slice(0, caret) + ch + cell.raw.slice(caret);
					caret += 1;
					events.emit('edit', typedEdit(CELL));
					await rendered();
				}
			}
		};
	}

	it('a trigger typed in a cell stays text and opens nothing', async () => {
		const h = cellHarness();
		await h.type('#wo');
		expect(h.menu.getOpen()).toBeNull();
		expect(h.menu.isOpen).toBe(false);
	});

	it('opening by value with the caret in a cell declines, writing nothing', () => {
		const h = cellHarness();
		expect(h.menu.openMenu(h.listed)).toBe(false);
		expect(h.commits).toEqual([]);
	});
});
