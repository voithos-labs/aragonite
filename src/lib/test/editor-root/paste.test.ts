// @vitest-environment jsdom
// The editor's one paste entry: which paste events it takes, where it aims each, and what it
// leaves to the browser (a text field in the root, a plugin's own editable, a block with no
// answer, an event something already handled).
// Miss-analysis: each block bound its own paste handler, so nothing asked of one place which
// events the editor takes, and a field inside the root kept its paste only by binding none.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createRootPaste } from '#lib/components/editor-root/paste.js';
import { scriptedClip } from '#lib/browser/clipboard.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import { registerEditor, __resetActiveEditorForTests } from '#lib/active-editor.js';
import { parse } from '#lib/core/parser.js';
import { createEditorEvents, type EditorError } from '#lib/editor-events.js';
import type { BlockComponent } from '#lib/block-component.js';
import type { SourceSplice } from '#lib/action-contracts.js';
import type { PasteImageHook } from '#lib/host-hooks.js';
import { noPlugins } from '#lib/schema/plugin-activation.js';
import { changedBytes } from '#lib/tree-operations/byte-changes.js';
import { fixtureReading } from '#lib/test/harness/fixture-grammar.js';
import { freshBytes } from '#lib/test/harness/copied-text.js';
import { WHOLE_BLOCK_INPUT_ATTR } from '#lib/selection/whole-block-input.js';
import { leafWriteLands } from '#lib/editor-actions/paste-coordinator.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { createPluginAsking } from '#lib/schema/plugin-asking.js';

// The fake commits record their bytes and write none, so no document here holds a paste to check.
vi.mock('#lib/invariants/install.js', async (original) => ({
	...(await original<typeof import('#lib/invariants/install.js')>()),
	assertPasteLanded: () => {}
}));

interface HarnessOptions {
	onPasteImage?: PasteImageHook;
	/** Reading mode, or a document a swap replaced: the editor takes no write. */
	refuses?: boolean;
	plain?: boolean;
	stale?: boolean;
	/** The document's stamp, for a row that has a swap retire it mid-paste. */
	stamp?: { live: boolean };
	/** Runs inside every commit, and as a paragraph opens under a block. */
	during?: () => void;
	/** Whether a paragraph opened under a block lands. */
	opens?: boolean;
}

const SOURCE = 'hello\n\n---\n\nworld\n';

function harness(options: HarnessOptions = {}) {
	const root = document.createElement('div');
	root.tabIndex = -1;
	document.body.append(root);
	registerEditor(root);
	const header = root.appendChild(document.createElement('header'));

	const selection = createSelectionState();
	const doc = parse(SOURCE);
	const commits: SourceSplice[] = [];
	const ranged: string[] = [];
	const opened: number[] = [];
	const steps: number[][] = [];
	const leafWrites: { path: number[]; raw: string }[] = [];
	const restored: { path: number[]; offset: number }[] = [];
	const events = createEditorEvents();
	const errors: EditorError[] = [];
	events.on('error', (e) => errors.push(e));
	const blocks = new Map<string, Partial<BlockComponent>>();
	const els = new Map<string, HTMLElement>();
	const bytes = freshBytes(() => doc);
	// What the paste holds of the document, and how much of it is held as each write lands.
	let holding = 0;
	const heldAtWrite: number[] = [];
	const hold = bytes.hold;
	bytes.hold = (range) => {
		const held = hold(range);
		let open = (holding++, true);
		return {
			get stale() {
				return held.stale;
			},
			now: (at) => held.now(at),
			end: () => (open && holding--, (open = false), held.end())
		};
	};

	/** A block's element in the root, editable unless told otherwise. */
	function block(path: number[], component: Partial<BlockComponent>, editable = true) {
		const el = root.appendChild(document.createElement('div'));
		el.setAttribute('data-block-path', JSON.stringify(path));
		if (editable) el.setAttribute('contenteditable', 'true');
		blocks.set(path.join(), component);
		els.set(path.join(), el);
		return el;
	}

	const paste = createRootPaste({
		get editorEl() {
			return root;
		},
		selection,
		context: {
			bytes,
			reading: fixtureReading(),
			controller: {
				admitsGesture: () => !options.refuses,
				undoStep: async (seed: { path: readonly number[] }, run: () => Promise<unknown>) => {
					steps.push([...seed.path]);
					await run();
				},
				flushDebouncedCheckpoint: () => {},
				holdLandings: async (run: () => Promise<unknown>) => [await run(), null],
				commitSource: async (splice: SourceSplice) => (
					heldAtWrite.push(holding),
					commits.push(splice),
					options.during?.(),
					true
				)
			},
			selection,
			getDoc: () => doc,
			activePlugins: noPlugins,
			pasteCoordinator: {
				writeAsTyped: (path: readonly number[], raw: string, _before: number, caret: number) => {
					heldAtWrite.push(holding);
					leafWrites.push({ path: [...path], raw });
					options.during?.();
					return Object.assign(Promise.resolve(true), { admitted: true, keepsCaret: false, caret });
				},
				landsAsWritten: (path: readonly number[], raw: string) =>
					leafWriteLands(doc, path, raw, defaultGrammarView)
			},
			caretLanding: {
				restore: async (to: { anchor: { path: number[]; offset: number } }) => {
					restored.push({ path: [...to.anchor.path], offset: to.anchor.offset });
					return 'applied';
				}
			}
		} as never,
		asking: createPluginAsking(),
		imports: new Map(),
		// A menu's paste reads the focused block's caret at the press: its end here.
		keepCaret: (run) => run(),
		followWrites: () => () => {},
		liveSelection: () => {
			const at = document.activeElement
				?.closest('[data-block-path]')
				?.getAttribute('data-block-path');
			const point = at && { path: JSON.parse(at) as number[], offset: 5 };
			return point ? { anchor: point, focus: point } : null;
		},
		holdRange: () => (selection.ownsRange ? { now: () => ({}) as never, release: () => {} } : null),
		pasteOverRange: async (clip) => (ranged.push(clip.text), true),
		insertParagraph: async (boundary) => {
			opened.push(boundary);
			options.during?.();
			return options.opens ?? false;
		},
		getBlockComponent: (path) => (blocks.get(path.join()) as BlockComponent) ?? null,
		getBlockElByPath: (path) => els.get(path.join()) ?? null,
		plainPaste: () => options.plain ?? false,
		onPasteImage: () => options.onPasteImage,
		events,
		isHostChrome: (node) => !!node && header.contains(node),
		stamps: { current: () => options.stamp ?? { live: !options.stale } } as never
	});

	function fire(
		target: EventTarget | null,
		{ text = 'P', files = [] as File[], prevented = false, html = '' } = {}
	) {
		let preventCount = prevented ? 1 : 0;
		const event = {
			type: 'paste',
			target,
			get defaultPrevented() {
				return preventCount > 0;
			},
			preventDefault: () => void preventCount++,
			clipboardData: {
				types: [...(text ? ['text/plain'] : []), ...(html ? ['text/html'] : [])],
				files,
				getData: (type: string) => (type === 'text/plain' ? text : type === 'text/html' ? html : '')
			}
		} as unknown as ClipboardEvent;
		paste.onPasteEvent(event, root);
		return { taken: preventCount > (prevented ? 1 : 0) };
	}

	/** The bytes each splice the paste committed leaves. */
	const written = () =>
		commits.map((splice) => changedBytes(SOURCE, 0, SOURCE.length, splice.changes));
	return {
		root,
		header,
		selection,
		paste,
		block,
		fire,
		ranged,
		opened,
		steps,
		commits,
		leafWrites,
		restored,
		written,
		errors,
		holding: () => holding,
		heldAtWrite
	};
}

const pngFile = () => new File([new Uint8Array([137, 80])], 'shot.png', { type: 'image/png' });
const answers = (start: number, end = start) => vi.fn(() => ({ start, end }));

beforeEach(() => {
	__resetActiveEditorForTests();
	document.body.replaceChildren();
});

describe('which paste events the editor takes', () => {
	it('takes a paste in a block’s own text, and asks the block where', () => {
		const h = harness();
		const preparePaste = vi.fn(() => null);
		const el = h.block([0], { preparePaste });
		const inner = el.appendChild(document.createElement('span'));

		expect(h.fire(inner).taken).toBe(true);
		expect(preparePaste).toHaveBeenCalledOnce();
	});

	it.each([
		['an input', () => document.createElement('input')],
		['a textarea', () => document.createElement('textarea')]
	])('leaves %s inside a block its own paste', (_, make) => {
		const h = harness();
		const preparePaste = vi.fn(() => null);
		const field = h.block([0], { preparePaste }, false).appendChild(make());

		expect(h.fire(field).taken).toBe(false);
		expect(preparePaste).not.toHaveBeenCalled();
	});

	it('leaves a plugin’s own editable field inside a block its paste', () => {
		const h = harness();
		const preparePaste = vi.fn(() => null);
		const view = h.block([0], { preparePaste }, false);
		// The block's text is elsewhere; the field is an editing host of the plugin's own.
		const field = h.root.appendChild(document.createElement('div'));
		field.setAttribute('data-block-path', '[0]');
		field.setAttribute('contenteditable', 'true');
		void view;

		expect(h.fire(field).taken).toBe(false);
		expect(preparePaste).not.toHaveBeenCalled();
	});

	it('leaves the browser the paste in an editable block that answers no paste', () => {
		const h = harness();
		const el = h.block([0], { focusable: true });

		expect(h.fire(el).taken).toBe(false);
		expect(h.commits).toEqual([]);
	});

	it('leaves an event a block already handled', () => {
		const h = harness();
		const preparePaste = vi.fn(() => null);
		const el = h.block([0], { preparePaste });

		expect(h.fire(el, { prevented: true }).taken).toBe(false);
		expect(preparePaste).not.toHaveBeenCalled();
	});

	it('leaves the host’s header and an element outside the root', () => {
		const h = harness();
		h.selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [2], offset: 5 });
		const outside = document.body.appendChild(document.createElement('div'));

		expect(h.fire(h.header).taken).toBe(false);
		expect(h.fire(outside).taken).toBe(false);
		expect(h.ranged).toEqual([]);
	});

	it('takes a paste at the body over the range the editor holds', async () => {
		const h = harness();
		h.selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [2], offset: 5 });

		expect(h.fire(document.body).taken).toBe(true);
		await vi.waitFor(() => expect(h.ranged).toEqual(['P']));
	});

	it('takes nothing at the body with no range, gap or widget held', () => {
		const h = harness();
		expect(h.fire(document.body).taken).toBe(false);
	});

	it('leaves the body’s paste to the editor that holds the claim', () => {
		const h = harness();
		h.selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [2], offset: 5 });
		const other = document.body.appendChild(document.createElement('div'));
		registerEditor(other);

		expect(h.fire(document.body).taken).toBe(false);
	});
});

describe('where a paste is aimed', () => {
	it('lands under a block focused whole, a blank line apart', async () => {
		const h = harness();
		const box = h.block([1], { focusable: true }, false);
		const proxy = box.appendChild(document.createElement('div'));
		proxy.setAttribute(WHOLE_BLOCK_INPUT_ATTR, '');
		proxy.setAttribute('contenteditable', 'true');

		expect(h.fire(proxy, { text: 'new' }).taken).toBe(true);
		await vi.waitFor(() => expect(h.written()).toEqual(['hello\n\n---\n\nnew\n\nworld\n']));
		expect(h.commits[0].op).toEqual({ kind: 'paste', detail: { count: 1 } });
	});

	it('hands the block’s answer to the core as that block’s bytes', async () => {
		const h = harness();
		const el = h.block([0], { preparePaste: answers(1, 4) });

		h.fire(el, { text: 'one\n\ntwo' });
		await vi.waitFor(() => expect(h.written()).toEqual(['hone\n\ntwoo\n\n---\n\nworld\n']));
	});

	// Miss-analysis: every paste over a selection changed its bytes, so none saw a copy pasted over
	// itself, which writes nothing and has no commit to end the selection.
	it('ends a selection pasted over with its own bytes as a caret after them', async () => {
		const h = harness();
		const el = h.block([0], { preparePaste: answers(1, 4) });

		h.fire(el, { text: 'ell' });
		await vi.waitFor(() => expect(h.restored).toEqual([{ path: [0], offset: 4 }]));
		expect(h.commits).toEqual([]);
		expect(h.leafWrites).toEqual([]);
	});

	it('asks nothing of a block the editor may not write to', () => {
		const h = harness({ refuses: true });
		const preparePaste = answers(0);
		const el = h.block([0], { preparePaste });

		// Taken all the same: the browser's paste would write where the editor refuses to.
		expect(h.fire(el).taken).toBe(true);
		expect(preparePaste).not.toHaveBeenCalled();
	});

	it('pastes nothing from an empty clipboard, and lets the block’s records go', async () => {
		const h = harness();
		const finish = vi.fn();
		const el = h.block([0], { preparePaste: () => ({ start: 0, end: 0, finish }) as never });

		h.fire(el, { text: '' });
		await vi.waitFor(() => expect(finish).toHaveBeenCalledWith(true));
		expect(h.commits).toEqual([]);
	});

	it('a menu’s paste asks the block as the clipboard arrives, not at the press', async () => {
		const h = harness();
		const preparePaste = answers(5);
		const el = h.block([0], { preparePaste });
		el.tabIndex = 0;
		el.focus();

		const aimed = h.paste.aim();
		expect(preparePaste).not.toHaveBeenCalled();
		await aimed?.(scriptedClip('!', true));
		// Text in one block is that block's own write, never the splice.
		expect(h.leafWrites).toEqual([{ path: [0], raw: 'hello!\n' }]);
		expect(h.commits).toEqual([]);
	});

	it('`below` opens a paragraph under the top-level block holding the caret, in one undo step', async () => {
		const h = harness();
		const el = h.block([2, 0], { preparePaste: answers(2) });
		el.tabIndex = 0;
		el.focus();

		// The harness opens none, so nothing is pasted: the paste goes nowhere else.
		expect(
			await h.paste.paste({ text: '- item', plain: false, asksRewrites: true }, { below: true })
		).toBe(false);
		expect(h.opened).toEqual([3]);
		expect(h.steps).toEqual([[2]]);
		expect(h.commits).toEqual([]);
	});

	// Miss-analysis: the draft arm's rows read the text it wrote, never what the paste answered, so
	// a paste a shown source took was reported as one that went nowhere.
	it('answers a paste a shown source drafted as taken, with no commit', async () => {
		const h = harness();
		const drafted: string[] = [];
		const draft = (text: string) => void drafted.push(text);
		const el = h.block([0], { preparePaste: () => ({ start: 2, end: 2, draft }) as never });
		el.tabIndex = 0;
		el.focus();

		expect(await h.paste.paste({ text: 'x', plain: false, asksRewrites: true })).toBe(true);
		expect(drafted).toEqual(['x']);
		expect(h.commits).toEqual([]);
		expect(h.leafWrites).toEqual([]);
	});

	it('refuses a paste made for a document a swap replaced', async () => {
		const h = harness({ stale: true });
		const el = h.block([0], { preparePaste: answers(0) });
		el.tabIndex = 0;
		el.focus();

		expect(await h.paste.paste({ text: 'x', plain: false, asksRewrites: true })).toBe(false);
		expect(h.commits).toEqual([]);
	});
});

// Miss-analysis: no row read what a paste held as it wrote, or after a block refused it or answered
// bytes that aren't there; the e2e rows read the record only once a paste settled.
describe('what a paste holds of the document', () => {
	it.each(['a block’s text', 'a gap'])(
		'lets go of all of it before it writes in %s',
		async (at) => {
			const h = harness();
			if (at !== 'a gap')
				h.fire(h.block([0], { preparePaste: answers(1, 4) }), { text: 'one\n\ntwo' });
			else {
				h.selection.setGapCaret({ parentPath: [], index: 1 });
				h.fire(document.body, { text: 'one\n\ntwo' });
			}
			await vi.waitFor(() => expect(h.heldAtWrite.length).toBeGreaterThan(0));
			expect(h.heldAtWrite).toEqual(h.heldAtWrite.map(() => 0));
			expect(h.holding()).toBe(0);
		}
	);

	it('lets the block’s records go where its answer names no bytes', () => {
		const h = harness();
		const finish = vi.fn();
		h.fire(h.block([0], { preparePaste: () => ({ start: 99, end: 99, finish }) as never }));
		expect(finish).toHaveBeenCalledWith(true);
		expect(h.holding()).toBe(0);
	});

	it('holds nothing once a block refused the paste', async () => {
		const h = harness();
		h.fire(h.block([0], { preparePaste: () => null }));
		await Promise.resolve();
		expect(h.holding()).toBe(0);
	});
});

// Miss-analysis: the only swap row had the document replaced before the paste began, so no row
// retired it while a paste waited on the clipboard, an import or its own commit.
describe('a paste whose document a swap replaced on the way', () => {
	/** A block at `path` holding the caret; `swap` retires the document's stamp. */
	function swappable(options: (swap: () => void) => HarnessOptions = () => ({}), path = [0]) {
		const stamp = { live: true };
		const swap = () => void (stamp.live = false);
		const h = harness({ ...options(swap), stamp });
		const el = h.block(path, { preparePaste: answers(0) });
		el.tabIndex = 0;
		el.focus();
		return { h, el, swap };
	}

	it('from a menu, writes nothing once the swap came while the clipboard was read', async () => {
		const { h, swap } = swappable();
		const aimed = h.paste.aim()!;
		swap();
		expect(await aimed(scriptedClip('x', true))).toBe(false);
		expect([h.commits, h.leafWrites]).toEqual([[], []]);
	});

	it.each([
		['a menu', (h: ReturnType<typeof harness>) => h.paste.aim()!(scriptedClip('x', true))],
		[
			'insertMarkdown',
			(h: ReturnType<typeof harness>) =>
				h.paste.paste({ text: 'x', plain: false, asksRewrites: true })
		]
	])('from %s, answers false once the swap came while it landed', async (_, paste) => {
		const { h } = swappable((swap) => ({ during: swap }));
		expect(await paste(h)).toBe(false);
		expect(h.commits.length + h.leafWrites.length).toBe(1);
	});

	it('below a block, pastes nothing once the swap came while the paragraph opened', async () => {
		const { h } = swappable((swap) => ({ opens: true, during: swap }), [1]);
		expect(
			await h.paste.paste({ text: 'x', plain: false, asksRewrites: true }, { below: true })
		).toBe(false);
		expect(h.opened).toEqual([2]);
		expect([h.commits, h.leafWrites]).toEqual([[], []]);
	});

	it('below a block, answers false once the swap came while the paste landed', async () => {
		let opened = false;
		const { h } = swappable(
			(swap) => ({ opens: true, during: () => (opened ? swap() : (opened = true)) }),
			[1]
		);
		expect(
			await h.paste.paste({ text: 'x', plain: false, asksRewrites: true }, { below: true })
		).toBe(false);
		expect(h.commits.length + h.leafWrites.length).toBe(1);
	});

	describe('with an image the host imports', () => {
		let answer: (markdown: string) => void = () => {};
		const importing = () => ({
			onPasteImage: () => new Promise<string>((resolve) => (answer = resolve))
		});

		it('writes nothing once the swap came while the host imported it', async () => {
			const { h, el, swap } = swappable(importing);
			h.fire(el, { text: '', files: [pngFile()] });
			swap();
			answer('![[shot.png]]');
			await vi.waitFor(() => expect(h.errors).toHaveLength(1));
			expect([h.commits, h.leafWrites]).toEqual([[], []]);
		});

		it('leaves alone a range the new document came to hold', async () => {
			const { h, el, swap } = swappable(importing);
			h.fire(el, { text: '', files: [pngFile()] });
			swap();
			h.selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [2], offset: 5 });
			answer('![[shot.png]]');
			await vi.waitFor(() => expect(h.errors).toHaveLength(1));
			expect(h.ranged).toEqual([]);
		});
	});
});

describe('a paste carrying images', () => {
	it('prevents before the import, then pastes what the host answers where it was aimed', async () => {
		const imported: string[] = [];
		const h = harness({
			onPasteImage: async (image) => (imported.push(image.suggestedName ?? ''), '![[shot.png]]')
		});
		h.selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [2], offset: 5 });

		expect(h.fire(document.body, { text: '', files: [pngFile()] }).taken).toBe(true);
		await vi.waitFor(() => expect(h.ranged).toEqual(['![[shot.png]]']));
		expect(imported).toEqual(['shot.png']);
	});

	// The host answers the paste it was asked about, so a range made while it imported keeps its text.
	it('lands where the paste was, not over a range the editor came to hold while the import ran', async () => {
		let answer: (markdown: string) => void = () => {};
		const h = harness({ onPasteImage: () => new Promise((resolve) => (answer = resolve)) });
		const finish = vi.fn();
		const el = h.block([0], { preparePaste: () => ({ start: 0, end: 0, finish }) as never });

		h.fire(el, { text: '', files: [pngFile()] });
		h.selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [2], offset: 5 });
		answer('![[shot.png]]');

		await vi.waitFor(() => expect(finish).toHaveBeenCalledWith(true));
		expect(h.ranged).toEqual([]);
		expect(h.leafWrites).toHaveLength(1);
	});

	// Miss-analysis: every picture row fired a paste event, and the menu rows read text alone.
	it('from a menu, hands the read’s pictures to the host’s import, as a paste event does', async () => {
		const h = harness({ onPasteImage: async () => '![[shot.png]]' });
		const el = h.block([0], { preparePaste: answers(5) });
		el.tabIndex = 0;
		el.focus();

		expect(await h.paste.aim()?.({ ...scriptedClip('', true), files: [pngFile()] })).toBe(true);
		expect(h.leafWrites).toEqual([{ path: [0], raw: 'hello![[shot.png]]\n' }]);
	});

	/** A paste of `files` by a paste event, or by a menu whose read carried them. */
	const PICTURE_ROUTES = [
		[
			'a paste event',
			(h: ReturnType<typeof harness>, el: HTMLElement, files: File[]) =>
				void h.fire(el, { text: '', files })
		],
		[
			'a menu',
			(h: ReturnType<typeof harness>, el: HTMLElement, files: File[]) => {
				el.tabIndex = 0;
				el.focus();
				void h.paste.aim()?.({ ...scriptedClip('', true), files });
			}
		]
	] as const;

	// Miss-analysis: only the paste event's route asked the block before the import, so a menu's
	// picture landed at wherever the caret had moved in the block by the host's answer.
	it.each(PICTURE_ROUTES)('from %s, asks the block where before the import waits', (_, paste) => {
		const h = harness({ onPasteImage: () => new Promise(() => {}) });
		const preparePaste = answers(0);
		paste(h, h.block([0], { preparePaste }), [pngFile()]);
		expect(preparePaste).toHaveBeenCalledOnce();
	});

	it.each(PICTURE_ROUTES)('from %s, lets the block go once the host declined', async (_, paste) => {
		const h = harness({ onPasteImage: async () => null });
		const finish = vi.fn();
		paste(h, h.block([0], { preparePaste: () => ({ start: 0, end: 0, finish }) as never }), [
			pngFile()
		]);
		await vi.waitFor(() => expect(finish).toHaveBeenCalledWith(true));
		expect(finish).toHaveBeenCalledOnce();
		expect([h.commits, h.leafWrites]).toEqual([[], []]);
	});

	// Miss-analysis: the refusing block's row fired a paste event alone, so a menu's second ask
	// of a block that answered null went unseen.
	it.each(PICTURE_ROUTES)(
		'from %s, asks a block that refuses once, and reports the picture that found nowhere to land',
		async (_, paste) => {
			const h = harness({ onPasteImage: async () => '![[shot.png]]' });
			const preparePaste = vi.fn(() => null);
			paste(h, h.block([0], { preparePaste }), [pngFile()]);
			await vi.waitFor(() => expect(h.errors.map((e) => e.origin)).toEqual(['clipboard']));
			expect(preparePaste).toHaveBeenCalledOnce();
		}
	);

	it('reports nothing for an imported image a shown source drafted', async () => {
		const h = harness({ onPasteImage: async () => '![[shot.png]]' });
		const drafted: string[] = [];
		const draft = (text: string) => void drafted.push(text);
		const el = h.block([0], { preparePaste: () => ({ start: 0, end: 0, draft }) as never });

		h.fire(el, { text: '', files: [pngFile()] });
		await vi.waitFor(() => expect(drafted).toEqual(['![[shot.png]]']));
		await Promise.resolve();
		expect(h.errors).toEqual([]);
	});

	it('reports a host import that fails, and pastes nothing', async () => {
		const h = harness({
			onPasteImage: async () => {
				throw new Error('disk full');
			}
		});
		h.selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [2], offset: 5 });

		h.fire(document.body, { text: '', files: [pngFile()] });
		await vi.waitFor(() => expect(h.errors.map((e) => e.origin)).toEqual(['clipboard']));
		expect(h.ranged).toEqual([]);
	});

	// The editor's picture copy carries a PNG beside its Markdown; pasted back it is that Markdown.
	it('pastes the text of a copy the editor marked, and asks the host nothing', async () => {
		const asked: string[] = [];
		const h = harness({ onPasteImage: async () => (asked.push('import'), '![[shot.png]]') });
		h.selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [2], offset: 5 });

		const html = '<img data-aragonite-copy="" src="data:image/png;base64,AA" alt="a">';
		h.fire(document.body, { text: '![a](x.png)', files: [pngFile()], html });
		await vi.waitFor(() => expect(h.ranged).toEqual(['![a](x.png)']));
		expect(asked).toEqual([]);
	});

	it('imports a picture whose HTML only names the editor as its generator', async () => {
		const asked: string[] = [];
		const h = harness({ onPasteImage: async () => (asked.push('import'), '![[shot.png]]') });
		h.selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [2], offset: 5 });

		const html = '<meta name="generator" content="aragonite"><img src="data:,">';
		h.fire(document.body, { text: '', files: [pngFile()], html });
		await vi.waitFor(() => expect(h.ranged).toEqual(['![[shot.png]]']));
		expect(asked).toEqual(['import']);
	});

	it('pastes the text when no hook is installed', async () => {
		const h = harness();
		h.selection.enterCrossBlock({ path: [0], offset: 0 }, { path: [2], offset: 5 });

		h.fire(document.body, { text: 'T', files: [pngFile()] });
		await vi.waitFor(() => expect(h.ranged).toEqual(['T']));
		expect(h.errors).toEqual([]);
	});
});
