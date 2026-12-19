// @vitest-environment jsdom
// The link card without mounting it: committing a url edit, and entering create or edit
// mode from a caret or a range.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { definitionsOf } from '#lib/core/inline/scan/definitions.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { createInlineRangeCommit } from '#lib/editor-actions/inline-range-commit.js';
import { createLinkCardCommitter } from '#lib/components/link-card/link-card-commit.js';
import { createTextMoves } from '#lib/components/overlays/text-moves.js';
import type { LinkTarget } from '#lib/components/blocks/text/link-at-point.js';
import { makeEditorActionsDeps } from '#lib/test/harness/editor-actions.js';
import { fixtureReading } from '../../harness/fixture-grammar';
import { settleEditor } from '#lib/test/harness/settle.js';
import type { NodeView } from '#lib/core/node-views.js';
import { standingHold } from '#lib/test/harness/held-range-input.js';
import { createLinkCardState } from '#lib/components/link-card/link-card-state.svelte.js';
import { enterLinkCardAtCaret } from '#lib/components/link-card/link-card-entry.js';
import type { CstNode } from '#lib/core/nodes.js';
import { createTextRender } from '#lib/components/blocks/text/text-render.js';
import { asDomTextOffset } from '#lib/core/coordinate-spaces.js';
import { createRangeAtDomTextOffsets } from '#lib/browser/offsets.js';
import { makeRenderHarness } from '#lib/test/harness/text-render.js';
import type { Reading } from '#lib/schema/reading.js';

describe('commit', () => {
	// What the card decides on top of the byte writer: which fields survive a URL edit, and when the
	// reference form is kept. The bytes themselves are the writer's business.

	function makeCard(source: string, linkStart = source.indexOf('[')) {
		const harness = makeEditorActionsDeps(parse(source).children);
		const map = definitionsOf(harness.doc.children);
		const controller = createUndoController(harness.deps);
		const committer = createLinkCardCommitter({
			getDoc: () => harness.doc,
			getEditorEl: () => null,
			getTarget: () => null,
			getCreateTarget: () => null,
			inlineRange: createInlineRangeCommit({ deps: harness.deps, controller }),
			events: harness.events,
			measureRange: () => [],
			reading: fixtureReading({ resolver: map.resolve, resolverSignature: map.signature }),
			textMoves: createTextMoves()
		});
		const raw = () => harness.doc.children[0].raw;
		return {
			committer,
			raw,
			harness,
			undoDepth: () => harness.deps.undoManager.getStacks().undo.length,
			landings: harness.landings,
			target: { path: [0], sourceStart: linkStart } as LinkTarget
		};
	}

	/** The card's Enter with the text field as it opened: a url edit alone. */
	function commitUrl(card: ReturnType<typeof makeCard>, url: string): void {
		card.committer.commit(card.target, url, card.committer.resolve(card.target)!.text);
	}

	/** The card's Enter after the text field changed, the url as it opened unless given. */
	function commitText(card: ReturnType<typeof makeCard>, text: string, url?: string): void {
		const resolved = card.committer.resolve(card.target)!;
		card.committer.commit(card.target, url ?? resolved.url, text);
	}

	describe('link card commit: which fields survive a url edit', () => {
		it('keeps a title the card never showed', async () => {
			const card = makeCard('Visit [x](old "Ti") now\n');
			commitUrl(card, 'new');
			await settleEditor();
			expect(card.raw()).toBe('Visit [x](new "Ti") now\n');
		});

		it('keeps the link text bytes, nested constructs and all', async () => {
			const card = makeCard('Visit [**b** c](old) now\n');
			commitUrl(card, 'new');
			await settleEditor();
			expect(card.raw()).toBe('Visit [**b** c](new) now\n');
		});

		it('an unchanged url writes nothing at all', async () => {
			const card = makeCard('Visit [x](old) now\n');
			commitUrl(card, 'old');
			await settleEditor();
			expect(card.raw()).toBe('Visit [x](old) now\n');
		});

		// Miss-analysis: the case above used a URL the serializer reproduces exactly, hiding the rewrite.
		it('an unchanged url never respells author bytes the serializer would normalize', async () => {
			const card = makeCard('Visit [x](<a b>) now\n');
			// What the field shows for the angle form, committed back untouched.
			expect(card.committer.resolve(card.target)?.url).toBe('a%20b');
			commitUrl(card, 'a%20b');
			await settleEditor();
			expect(card.raw()).toBe('Visit [x](<a b>) now\n');
		});
	});

	describe('link card commit: the create half', () => {
		it('creates the wrap over the range and lands the caret at the construct start', async () => {
			const card = makeCard('Alpha bravo charlie\n');
			card.committer.commitCreate({ path: [0], start: 6, end: 11 }, 'https://n.test/x', 'bravo');
			await settleEditor();
			await settleEditor();
			expect(card.raw()).toBe('Alpha [bravo](https://n.test/x) charlie\n');
			expect(card.landings).toMatchObject([{ leafPath: [0], offset: 6 }]);
		});

		it('a range the join declines writes nothing', async () => {
			const card = makeCard('Visit [x](old) now\n');
			card.committer.commitCreate({ path: [0], start: 2, end: 9 }, 'https://n.test/x', 'sit [x');
			await settleEditor();
			expect(card.raw()).toBe('Visit [x](old) now\n');
			expect(card.landings).toEqual([]);
		});
	});

	describe('link card commit: reference forms', () => {
		const DOC = 'Read [docs][ref] later\n\n[ref]: https://example.com/d\n';

		it('resolves the destination the definition supplies', () => {
			const card = makeCard(DOC);
			expect(card.committer.resolve(card.target)?.url).toBe('https://example.com/d');
		});

		it('a new url inlines the form and leaves the definition alone', async () => {
			const card = makeCard(DOC);
			commitUrl(card, 'https://example.com/new');
			await settleEditor();
			expect(card.raw()).toBe('Read [docs](https://example.com/new) later\n');
		});

		it('remove-link unwraps to the text, definition untouched', async () => {
			const card = makeCard(DOC);
			card.committer.removeLink(card.target);
			await settleEditor();
			expect(card.raw()).toBe('Read docs later\n');
		});
	});

	// Miss-analysis: #807, the committer took a url alone, so nothing wrote a link's text.
	describe('link card commit: the text field', () => {
		it('writes a new text and a new url together as one undo step', async () => {
			const card = makeCard('Visit [x](old) now\n');
			commitText(card, 'new text', 'https://n.test/');
			await settleEditor();
			expect(card.raw()).toBe('Visit [new text](https://n.test/) now\n');
			expect(card.undoDepth()).toBe(1);
		});

		it('keeps a shortcut reference’s destination, its definition untouched', async () => {
			const card = makeCard('Read [ref] later\n\n[ref]: https://example.com/d\n');
			commitText(card, 'the docs');
			await settleEditor();
			expect(card.raw()).toBe('Read [the docs][ref] later\n');
			expect(card.harness.doc.children[1].raw).toBe('[ref]: https://example.com/d\n');
		});

		it('writes nothing for text the field may not change', async () => {
			const card = makeCard('Visit [**b** c](u) now\n');
			expect(card.committer.resolve(card.target)).toMatchObject({
				text: 'b c',
				textEditable: false
			});
			commitText(card, 'other');
			await settleEditor();
			expect(card.raw()).toBe('Visit [**b** c](u) now\n');
		});

		it('creates a link over a selection showing the field’s text', async () => {
			const card = makeCard('Alpha bravo charlie\n');
			const range = { path: [0], start: 6, end: 11 };
			expect(card.committer.createText(range)).toBe('bravo');
			card.committer.commitCreate(range, 'https://n.test/x', 'delta');
			await settleEditor();
			expect(card.raw()).toBe('Alpha [delta](https://n.test/x) charlie\n');
		});
	});
});

// Miss-analysis (#814): an autolink opened no card, so every commit row edited a bracketed link.
describe('commit on an autolink, whose text is its URL', () => {
	const BARE = 'See https://a.test/x now\n';
	const ANGLE = 'See <https://a.test/x> now\n';

	function makeAutolinkCard(source: string) {
		const harness = makeEditorActionsDeps(parse(source).children);
		const controller = createUndoController(harness.deps);
		const committer = createLinkCardCommitter({
			getDoc: () => harness.doc,
			getEditorEl: () => null,
			getTarget: () => null,
			getCreateTarget: () => null,
			inlineRange: createInlineRangeCommit({ deps: harness.deps, controller }),
			events: harness.events,
			measureRange: () => [],
			reading: fixtureReading(),
			textMoves: createTextMoves()
		});
		const target: LinkTarget = { path: [0], sourceStart: 4 };
		return { committer, target, raw: () => harness.doc.children[0].raw };
	}

	async function commit(source: string, url: string, text?: string): Promise<string> {
		const card = makeAutolinkCard(source);
		const resolved = card.committer.resolve(card.target)!;
		card.committer.commit(card.target, url, text ?? resolved.text);
		await settleEditor();
		return card.raw();
	}

	it('shows the URL in both fields', () => {
		const card = makeAutolinkCard(BARE);
		expect(card.committer.resolve(card.target)).toMatchObject({
			text: 'https://a.test/x',
			url: 'https://a.test/x',
			textEditable: true
		});
	});

	it('a new URL with the text untouched rewrites the autolink in its own form', async () => {
		expect(await commit(BARE, 'https://b.test/y')).toBe('See https://b.test/y now\n');
		expect(await commit(ANGLE, 'https://b.test/y')).toBe('See <https://b.test/y> now\n');
	});

	it('a www. URL shows its own text, and a new URL replaces both', async () => {
		const card = makeAutolinkCard('See www.a.test now\n');
		expect(card.committer.resolve(card.target)).toMatchObject({
			text: 'www.a.test',
			url: 'http://www.a.test'
		});
		expect(await commit('See www.a.test now\n', 'https://b.test')).toBe('See https://b.test now\n');
	});

	// Miss-analysis: every URL edit started from an autolink whose text is its whole URL, never an
	// email or `www.` one, whose text leaves out the scheme the URL has.
	it.each([
		['See <foo@bar.test> now\n', 'mailto:zz@bar.test', 'See <zz@bar.test> now\n'],
		['See foo@bar.test now\n', 'mailto:zz@bar.test', 'See zz@bar.test now\n'],
		['See www.a.test now\n', 'http://www.zz.test', 'See www.zz.test now\n'],
		['See <foo@bar.test> now\n', 'mailto:www.zz.test', 'See <mailto:www.zz.test> now\n']
	])('%s with the URL %s keeps the spelling that leaves out its scheme', async (doc, url, out) => {
		expect(await commit(doc, url)).toBe(out);
	});

	it('an email given its own address as text stays an autolink', async () => {
		expect(await commit('See <foo@bar.test> now\n', 'mailto:zz@bar.test', 'zz@bar.test')).toBe(
			'See <zz@bar.test> now\n'
		);
	});

	it('a URL no autolink form holds takes the brackets, showing that URL', async () => {
		expect(await commit(BARE, 'mailto:x@y.test?subject=a b')).toBe(
			'See [mailto:x@y.test?subject=a b](mailto:x@y.test?subject=a%20b) now\n'
		);
	});

	it('a new text writes a bracketed link to the same URL', async () => {
		expect(await commit(BARE, 'https://a.test/x', 'the site')).toBe(
			'See [the site](https://a.test/x) now\n'
		);
	});

	it('a text set to the new URL keeps it an autolink', async () => {
		expect(await commit(ANGLE, 'https://b.test/y', 'https://b.test/y')).toBe(
			'See <https://b.test/y> now\n'
		);
	});
});

describe('create entry', () => {
	// How create mode opens and refuses: the state's own `canOpenCreate` check, and the entry's own
	// check of the range before it. The chord is the only entry allowed to create.

	function makeState(allowCreate: () => boolean = () => true) {
		const onOpen = vi.fn();
		const card = createLinkCardState({
			onOpen,
			canOpen: () => true,
			canEnter: () => true,
			canOpenCreate: allowCreate,
			hold: standingHold
		});
		return { card, onOpen };
	}

	describe('the create entry point', () => {
		it('declines when canOpenCreate says no, placing nothing', () => {
			const { card, onOpen } = makeState(() => false);
			expect(card.enterCreate({ path: [0], start: 1, end: 3 })).toBe(false);
			expect(card.getCreateTarget()).toBeNull();
			expect(onOpen).not.toHaveBeenCalled();
		});

		it('puts the caret at the range, snapshots the caret and bumps the focus epoch', () => {
			const { card, onOpen } = makeState();
			expect(card.enterCreate({ path: [0], start: 6, end: 11 })).toBe(true);
			expect(card.getCreateTarget()).toEqual({ path: [0], start: 6, end: 11 });
			expect(onOpen).toHaveBeenCalledTimes(1);
			expect(card.getFocusEpoch()).toBeGreaterThan(0);
		});

		it('one card, one target: each entry kind clears the other, and close clears both', () => {
			const { card } = makeState();
			card.enterCreate({ path: [0], start: 6, end: 11 });
			card.enter({ path: [0], sourceStart: 6 });
			expect(card.getCreateTarget()).toBeNull();
			expect(card.getTarget()).not.toBeNull();
			card.enterCreate({ path: [0], start: 6, end: 11 });
			expect(card.getTarget()).toBeNull();
			expect(card.getCreateTarget()).not.toBeNull();
			card.close();
			expect(card.getCreateTarget()).toBeNull();
		});
	});

	describe('the chord entry vets the range before the entry point', () => {
		function enter(
			card: ReturnType<typeof makeState>['card'],
			source: string,
			selection: { start: number; end: number } | null,
			mode: 'live' | 'source' = 'live',
			spansBlocks = false
		): void {
			enterLinkCardAtCaret({
				holdsWidget: false,
				contentEl: document.createElement('div'),
				block: parse(source).children[0] as NodeView,
				path: [0],
				card,
				enterWidget: () => {},
				selection,
				spansBlocks,
				reading: fixtureReading({}, mode)
			});
		}

		it('a plain-text selection enters create mode on the range', () => {
			const { card } = makeState();
			enter(card, 'Alpha bravo charlie\n', { start: 6, end: 11 });
			expect(card.getCreateTarget()).toEqual({ path: [0], start: 6, end: 11 });
		});

		it('a selection crossing a link declines: neither card mode opens', () => {
			const { card } = makeState();
			enter(card, 'Visit [example](https://e.c) now\n', { start: 2, end: 9 });
			expect(card.getCreateTarget()).toBeNull();
			expect(card.getTarget()).toBeNull();
		});

		it('outside live mode the chord enters nothing', () => {
			const { card } = makeState();
			enter(card, 'Alpha bravo charlie\n', { start: 6, end: 11 }, 'source');
			expect(card.getCreateTarget()).toBeNull();
		});

		it('a degenerate range is not a create gesture', () => {
			const { card } = makeState();
			enter(card, 'Alpha bravo charlie\n', { start: 6, end: 6 });
			expect(card.getCreateTarget()).toBeNull();
		});

		// A cross-block drag reads as a range running to this block's end, one nobody selected.
		// Miss-analysis: every case supplied a range the caller had measured, never an untrusted one.
		it('a cross-block range enters nothing, whatever the block-local offsets say', () => {
			const { card, onOpen } = makeState();
			enter(card, 'Alpha bravo charlie\n', { start: 6, end: 19 }, 'live', true);
			expect(card.getCreateTarget()).toBeNull();
			expect(card.getTarget()).toBeNull();
			expect(onOpen).not.toHaveBeenCalled();
		});
	});
});

describe('range entry', () => {
	// A chord over a range inside one link edits that link, since create refuses those bytes.
	// Miss-analysis: create cases used ranges over plain text or across a construct, never inside one.

	/** `Visit [example](https://x.com) now`: the link spans [6, 30), ` now` runs to 34. */
	const LINKED = 'Visit [example](https://x.com) now\n';

	function mount(source: string): {
		el: HTMLElement;
		node: CstNode;
		reading: Reading;
	} {
		const node = parse(source).children[0];
		const harness = makeRenderHarness(node, { mode: 'live' });
		createTextRender(harness.deps).render();
		return { el: harness.el, node, reading: fixtureReading() };
	}

	/** A real DOM range over raw offsets: a prose block with no marker prefix maps one to one. */
	function seat(el: HTMLElement, start: number, end: number): void {
		const sel = window.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(createRangeAtDomTextOffsets(el, asDomTextOffset(start), asDomTextOffset(end))!);
	}

	function makeCard(crossBlock = false) {
		return createLinkCardState({
			onOpen: () => {},
			canOpen: () => window.getSelection()?.isCollapsed !== false,
			canEnter: () => !crossBlock,
			canOpenCreate: () => true,
			hold: standingHold
		});
	}

	function press(
		source: string,
		start: number,
		end: number,
		spansBlocks = false
	): ReturnType<typeof makeCard> {
		const { el, node, reading } = mount(source);
		seat(el, start, end);
		const card = makeCard(spansBlocks);
		enterLinkCardAtCaret({
			holdsWidget: false,
			contentEl: el,
			block: node,
			path: [0],
			reading: fixtureReading(reading, 'live'),
			card,
			enterWidget: () => {},
			selection: start === end ? null : { start, end },
			spansBlocks
		});
		return card;
	}

	afterEach(() => {
		document.body.replaceChildren();
		window.getSelection()?.removeAllRanges();
	});

	describe('the chord over a range inside a link', () => {
		it('enters that link’s card, with the focus epoch the chord must supply', () => {
			const card = press(LINKED, 8, 12);
			expect(card.getTarget()).toEqual({ path: [0], sourceStart: 6 });
			expect(card.getCreateTarget()).toBeNull();
			expect(card.getFocusEpoch()).toBeGreaterThan(0);
		});

		it('takes the whole construct’s own bytes as inside it', () => {
			expect(press(LINKED, 6, 30).getTarget()).toEqual({ path: [0], sourceStart: 6 });
		});

		it('a range running out of the link keeps the create fork, which declines those bytes', () => {
			const card = press(LINKED, 2, 10);
			expect(card.getTarget()).toBeNull();
			expect(card.getCreateTarget()).toBeNull();
		});

		it('a range over plain text still creates', () => {
			expect(press(LINKED, 30, 34).getCreateTarget()).toEqual({ path: [0], start: 30, end: 34 });
		});

		it('a collapsed caret inside the link enters it, as it always did', () => {
			expect(press(LINKED, 10, 10).getTarget()).toEqual({ path: [0], sourceStart: 6 });
		});

		it('a collapsed caret inside a bare URL enters its card', () => {
			expect(press('Visit https://x.com now\n', 10, 10).getTarget()).toEqual({
				path: [0],
				sourceStart: 6
			});
		});

		// The one check the entry cannot make for itself: block-local offsets are invented there.
		it('a cross-block range enters nothing, even with the offsets inside the link', () => {
			const card = press(LINKED, 8, 12, true);
			expect(card.getTarget()).toBeNull();
			expect(card.getCreateTarget()).toBeNull();
		});
	});
});
