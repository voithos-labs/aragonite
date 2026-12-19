import { test, expect } from '../../fixtures';
import type { Page } from '@playwright/test';
import { EditorPage } from '../../editor-page';
import { PluginsPage } from '../plugins/helpers';
import { WORD_MODIFIER, edgeKey } from '../../platform-keys';
import { landAt } from './helpers';

// What a key that empties a formatted run leaves behind: every kind, every way the run was made,
// every placement and every way of emptying it, then what the next key does. Rows come from the
// tables below, one test each, so a failure names its row.
// Requirements: e2e/requirements/presentation/presentation-live-emptied-run.md.

type Mode = 'live' | 'source' | 'preview-inline' | 'preview-block';
type Made = 'typed' | 'chord' | 'loaded';
type Place = 'line' | 'sentence' | 'list' | 'quote' | 'cell';
type Emptied = 'backspace' | 'delete' | 'select' | 'cut' | 'word' | 'over' | 'soft';
type Then = 'letter' | 'backspace2' | 'arrows' | 'click' | 'blur' | 'enter' | 'chord' | 'undo';

interface Kind {
	name: string;
	open: string;
	close: string;
	chord?: string;
	/** How a typed run is made, or why it cannot be. */
	typed: 'pair' | 'by-hand' | { unreachable: string };
	seed?: 'highlight-mark' | 'comment-anchor';
}

const KINDS: readonly Kind[] = [
	{ name: 'emphasis *', open: '*', close: '*', chord: 'ControlOrMeta+i', typed: 'pair' },
	{ name: 'emphasis _', open: '_', close: '_', typed: 'pair' },
	{ name: 'strong **', open: '**', close: '**', chord: 'ControlOrMeta+b', typed: 'pair' },
	{ name: 'strong __', open: '__', close: '__', typed: 'pair' },
	{ name: 'strike ~~', open: '~~', close: '~~', chord: 'ControlOrMeta+Shift+X', typed: 'pair' },
	{ name: 'strike ~', open: '~', close: '~', typed: 'by-hand' },
	{ name: 'code `', open: '`', close: '`', chord: 'ControlOrMeta+e', typed: 'pair' },
	{
		name: 'code ``',
		open: '``',
		close: '``',
		typed: { unreachable: 'the second backtick steps over the twin, so no two-backtick run opens' }
	},
	{
		name: 'mark ==',
		open: '==',
		close: '==',
		chord: 'ControlOrMeta+Shift+h',
		typed: 'pair',
		seed: 'highlight-mark'
	},
	{
		name: 'marker pair',
		open: '{>>a}',
		close: '{<<a}',
		typed: { unreachable: 'no key or chord writes a marker pair; a plugin command does' },
		seed: 'comment-anchor'
	},
	{
		name: 'link',
		open: '[',
		close: '](u)',
		typed: { unreachable: 'a typed link ends past its destination, not inside its text' }
	}
];

const kind = (name: string): Kind => KINDS.find((k) => k.name === name)!;

/** The document around the run's slot, `fill` standing in the slot. */
const TEMPLATE: Record<Place, (fill: string) => string> = {
	line: (f) => `inline bug\n\n${f}\n\ntail words\n`,
	sentence: (f) => `inline bug ${f}\n\ntail words\n`,
	list: (f) => `- inline bug ${f}\n\ntail words\n`,
	quote: (f) => `> inline bug ${f}\n\ntail words\n`,
	cell: (f) => `| inline bug ${f} |\n| - |\n| z |\n\ntail words\n`
};

/** The document a run made by keys starts from. */
const BARE: Record<Place, string> = {
	line: 'inline bug\n\ntail words\n',
	sentence: 'inline bug\n\ntail words\n',
	list: '- inline bug\n\ntail words\n',
	quote: '> inline bug\n\ntail words\n',
	cell: '| inline bug |\n| - |\n| z |\n\ntail words\n'
};

/** The leaf holding the run, after the setup has made it. */
const PATH: Record<Place, number[]> = {
	line: [1],
	sentence: [0],
	list: [0, 0, 0],
	quote: [0, 0],
	cell: [0, 0, 0]
};

/** The leaf the setup starts typing in: a line's run gets a paragraph of its own by Enter. */
const START: Record<Place, number[]> = { ...PATH, line: [0] };
/** The block a click away lands on. */
const TAIL: Record<Place, number> = { line: 2, sentence: 1, list: 1, quote: 1, cell: 1 };

const CONTENT = 'yo';
const run = (k: Kind, text: string) => `${k.open}${text}${k.close}`;

interface Row {
	kind: Kind;
	made: Made;
	place: Place;
	emptied: Emptied;
	then: Then;
	mode: Mode;
	/** The source once the row has run: a key at the caret leaves the emptied pair on screen. */
	expected: string;
	/** The source once the run is emptied, before the next key. */
	afterEmpty: string;
	/** Set where the row cannot be reached, with the reason. */
	skip?: string;
}

/* ---- The rows ---- */

/** Why a run of `k` cannot be made by `made` at `place`, or null where it can. */
function unreachable(k: Kind, made: Made, place: Place): string | null {
	if (made === 'chord' && !k.chord) return `no chord writes ${k.name}`;
	if (made === 'typed' && typeof k.typed === 'object') return k.typed.unreachable;
	if (made === 'typed' && place === 'line' && ['**', '__', '~~'].includes(k.open))
		return 'a doubled delimiter typed at a line start steps over its twin, so no run opens';
	return null;
}

/** A key at the caret: it leaves the emptied run's delimiters on screen. */
const CARET_PRESSES: readonly Emptied[] = ['backspace', 'delete', 'soft'];

/** Where the emptied pair alone on its line would read as a divider or a fence. */
const changesKind = (k: Kind, place: Place) =>
	place === 'line' && ['**', '__', '~~', '``'].includes(k.open);

/** What the slot holds once the run is emptied and `typed` is typed: inside the pair where the
 *  emptying left it. */
function slotFill(k: Kind, place: Place, emptied: Emptied, typed: string): string {
	if (emptied === 'over') return run(k, `w${typed}`);
	// A marker pair keeps both sides around no text, and a letter there goes between them.
	if (k.name === 'marker pair') return run(k, typed);
	if (k.name === 'link' || !CARET_PRESSES.includes(emptied) || changesKind(k, place)) return typed;
	return run(k, typed);
}

/** The document once the run is emptied, before the next key. An emptied line stays an empty
 *  paragraph, and a cell trims the space the run stood after. */
function emptiedDoc(r: Pick<Row, 'kind' | 'place' | 'emptied'>): string {
	const fill = slotFill(r.kind, r.place, r.emptied, '');
	if (fill === '' && r.place === 'line') return 'inline bug\n\n\ntail words\n';
	return fill === '' && r.place === 'cell' ? BARE.cell : TEMPLATE[r.place](fill);
}

function row(
	k: Kind,
	made: Made,
	place: Place,
	emptied: Emptied,
	then: Then,
	mode: Mode,
	expected: string
): Row {
	const skip = unreachable(k, made, place);
	const afterEmpty = emptiedDoc({ kind: k, place, emptied });
	return {
		kind: k,
		made,
		place,
		emptied,
		then,
		mode,
		expected,
		afterEmpty,
		...(skip ? { skip } : {})
	};
}

const ROWS: Row[] = [];

// Every kind, made every way, in every placement: emptied by Backspace, read by the next letter.
for (const k of KINDS)
	for (const made of ['typed', 'chord', 'loaded'] as const)
		for (const place of ['line', 'sentence', 'list', 'quote', 'cell'] as const)
			ROWS.push(
				row(
					k,
					made,
					place,
					'backspace',
					'letter',
					'live',
					TEMPLATE[place](slotFill(k, place, 'backspace', 'x'))
				)
			);

// Every way of emptying, on four kinds, alone on a line and in a sentence.
for (const emptied of ['delete', 'select', 'cut', 'word', 'over', 'soft'] as const)
	for (const name of ['code `', 'strong **', 'emphasis *', 'mark =='])
		for (const place of ['line', 'sentence'] as const) {
			const k = kind(name);
			const made = unreachable(k, 'typed', place) ? 'chord' : 'typed';
			ROWS.push(
				row(
					k,
					made,
					place,
					emptied,
					'letter',
					'live',
					TEMPLATE[place](slotFill(k, place, emptied, 'x'))
				)
			);
		}

/** What each key after the emptying leaves, on code alone on a line and strong in a sentence. */
const THEN_EXPECTED: Record<Exclude<Then, 'letter'>, Record<'line' | 'sentence', string>> = {
	backspace2: { line: TEMPLATE.line('x'), sentence: TEMPLATE.sentence('x') },
	arrows: { line: TEMPLATE.line('`x`'), sentence: TEMPLATE.sentence('**x**') },
	click: { line: TEMPLATE.line('``x'), sentence: TEMPLATE.sentence('****x') },
	blur: { line: TEMPLATE.line('`x`'), sentence: TEMPLATE.sentence('**x**') },
	enter: {
		line: 'inline bug\n\n`\n\nx`\n\ntail words\n',
		sentence: 'inline bug **\n\nx**\n\ntail words\n'
	},
	chord: { line: TEMPLATE.line('x'), sentence: TEMPLATE.sentence('x') },
	undo: { line: TEMPLATE.line('`yox`'), sentence: TEMPLATE.sentence('**yox**') }
};

const THEN_SHAPES = [
	{ k: kind('code `'), place: 'line' },
	{ k: kind('strong **'), place: 'sentence' }
] as const;

for (const then of Object.keys(THEN_EXPECTED) as (keyof typeof THEN_EXPECTED)[])
	for (const { k, place } of THEN_SHAPES)
		ROWS.push(row(k, 'typed', place, 'backspace', then, 'live', THEN_EXPECTED[then][place]));

/** The modes that paint their delimiters keep the emptied pair on screen, so each writes the bytes
 *  it shows: the letter goes inside, a second Backspace or the chord takes the pair. */
const REFERENCE: Record<'line' | 'sentence', Partial<Record<Then, string>>> = {
	line: {
		letter: TEMPLATE.line('`x`'),
		backspace2: TEMPLATE.line('x'),
		chord: TEMPLATE.line('x'),
		undo: TEMPLATE.line('`yox`')
	},
	sentence: {
		letter: TEMPLATE.sentence('**x**'),
		backspace2: TEMPLATE.sentence('x'),
		chord: TEMPLATE.sentence('x'),
		undo: TEMPLATE.sentence('**yox**')
	}
};

for (const mode of ['source', 'preview-inline', 'preview-block'] as const)
	for (const { k, place } of THEN_SHAPES)
		for (const [then, expected] of Object.entries(REFERENCE[place]))
			ROWS.push(row(k, 'typed', place, 'backspace', then as Then, mode, expected));

/* ---- Driving a row ---- */

async function open(page: Page, r: Row, doc: string): Promise<EditorPage> {
	if (!r.kind.seed) {
		const ep = new EditorPage(page);
		await ep.openDocument(doc, `?presentationMode=${r.mode}`);
		return ep;
	}
	const pp = new PluginsPage(page);
	await pp.gotoPlugins(r.kind.seed);
	await pp.setPresentationMode(r.mode);
	await pp.loadContent(doc);
	return pp;
}

/** Presses each key, letting the render settle after every one, so a key reads the caret the
 *  previous key left. */
async function keys(ep: EditorPage, ...pressed: string[]): Promise<void> {
	for (const key of pressed) {
		await ep.page.keyboard.press(key);
		await ep.waitForRenderFlush();
	}
}

async function type(ep: EditorPage, text: string): Promise<void> {
	for (const ch of text) {
		await ep.page.keyboard.type(ch);
		await ep.waitForRenderFlush();
	}
}

/** A soft keyboard's Backspace: the `beforeinput` arrives with no keydown before it. */
async function softBackspace(ep: EditorPage): Promise<void> {
	await ep.page.evaluate(() =>
		(document.activeElement as HTMLElement).dispatchEvent(
			new InputEvent('beforeinput', {
				inputType: 'deleteContentBackward',
				bubbles: true,
				cancelable: true
			})
		)
	);
	await ep.waitForRenderFlush();
}

/** Makes the run with `yo` in it and leaves the caret after its last letter. */
async function makeRun(ep: EditorPage, r: Row): Promise<void> {
	await ep.focusBlockAtPath(r.made === 'loaded' ? PATH[r.place] : START[r.place], 0);
	await keys(ep, edgeKey('lineEnd'));
	if (r.made === 'loaded') return;
	await keys(ep, r.place === 'line' ? 'Enter' : 'Space');
	if (r.made === 'chord') await keys(ep, r.kind.chord!);
	else await type(ep, r.kind.open);
	await type(ep, CONTENT);
	if (r.made === 'typed' && r.kind.typed === 'by-hand') await type(ep, r.kind.close);
	await ep.endTypingBatch();
}

const selectContent = (ep: EditorPage) => keys(ep, 'Shift+ArrowLeft', 'Shift+ArrowLeft');

const EMPTY: Record<Emptied, (ep: EditorPage) => Promise<void>> = {
	backspace: (ep) => keys(ep, 'Backspace', 'Backspace'),
	delete: (ep) => keys(ep, 'ArrowLeft', 'ArrowLeft', 'Delete', 'Delete'),
	select: async (ep) => {
		await selectContent(ep);
		await keys(ep, 'Backspace');
	},
	cut: async (ep) => {
		await selectContent(ep);
		await keys(ep, 'ControlOrMeta+x');
	},
	word: (ep) => keys(ep, `${WORD_MODIFIER}+Backspace`),
	over: async (ep) => {
		await selectContent(ep);
		await type(ep, 'w');
	},
	soft: async (ep) => {
		await softBackspace(ep);
		await softBackspace(ep);
	}
};

/** Clicks the tail block, then the run's block, then End: the caret back where it was. */
async function clickAwayAndBack(ep: EditorPage, r: Row): Promise<void> {
	await ep.clickBlock(TAIL[r.place]);
	await ep.waitForRenderFlush();
	await ep.clickBlockAtPath(PATH[r.place], 0);
	await keys(ep, edgeKey('lineEnd'));
}

async function blurAndFocus(ep: EditorPage): Promise<void> {
	await ep.page.evaluate(() => {
		const el = document.activeElement as HTMLElement;
		el.blur();
		el.focus();
	});
	await ep.waitForRenderFlush();
}

const THEN: Record<Then, (ep: EditorPage, r: Row) => Promise<void>> = {
	letter: (ep) => type(ep, 'x'),
	backspace2: async (ep) => {
		await keys(ep, 'Backspace');
		await type(ep, 'x');
	},
	arrows: async (ep) => {
		await keys(ep, 'ArrowLeft', 'ArrowRight');
		await type(ep, 'x');
	},
	click: async (ep, r) => {
		await clickAwayAndBack(ep, r);
		await type(ep, 'x');
	},
	blur: async (ep) => {
		await blurAndFocus(ep);
		await type(ep, 'x');
	},
	enter: async (ep) => {
		await keys(ep, 'Enter');
		await type(ep, 'x');
	},
	chord: async (ep, r) => {
		await keys(ep, r.kind.chord!);
		await type(ep, 'x');
	},
	undo: async (ep) => {
		await keys(ep, 'ControlOrMeta+z');
		await type(ep, 'x');
	}
};

/** The document the row loads: the run already in it, or the bare slot for a run made by keys. */
function startDoc(r: Row): string {
	return r.made === 'loaded' ? TEMPLATE[r.place](run(r.kind, CONTENT)) : BARE[r.place];
}

const title = (r: Row) =>
	`${r.mode}: ${r.kind.name}, ${r.made}, ${r.place}, emptied by ${r.emptied}, then ${r.then}`;

for (const r of ROWS) {
	test(title(r), async ({ page }) => {
		test.skip(r.skip !== undefined, r.skip);
		const ep = await open(page, r, startDoc(r));
		await makeRun(ep, r);
		await EMPTY[r.emptied](ep);
		const afterEmpty = await ep.bridge.getSource();
		const paints = await page.evaluate(() => (document.activeElement as HTMLElement).innerText);
		await THEN[r.then](ep, r);
		const source = () => ep.bridge.getSource();
		try {
			expect(afterEmpty, 'the source once the run is emptied').toBe(r.afterEmpty);
			await expect.poll(source, { timeout: 1500 }).toBe(r.expected);
		} finally {
			// What the row saw, for a run that compares one tree's grid with another's.
			const observed = { afterEmpty, paints, final: await source(), expected: r.expected };
			test.info().annotations.push({ type: 'observed', description: JSON.stringify(observed) });
		}
	});
}

/* ---- Controls ---- */

for (const name of ['emphasis *', 'strong **', 'strike ~~', 'code `', 'mark ==']) {
	const k = kind(name);
	const r = row(k, 'chord', 'sentence', 'backspace', 'letter', 'live', '');
	test(`live: ${name}, the chord with nothing typed still wraps the next letter`, async ({
		page
	}) => {
		const ep = await open(page, r, BARE.sentence);
		await ep.focusBlockAtPath(START.sentence, 0);
		await keys(ep, edgeKey('lineEnd'), 'Space', k.chord!);
		await type(ep, 'x');
		await expect.poll(() => ep.bridge.getSource()).toBe(TEMPLATE.sentence(run(k, 'x')));
	});
}

test('live: Mod+I, a letter, Backspace, Mod+I, a letter types the last letter plain', async ({
	page
}) => {
	const r = row(kind('emphasis *'), 'chord', 'sentence', 'backspace', 'chord', 'live', '');
	const ep = await open(page, r, BARE.sentence);
	await ep.focusBlockAtPath(START.sentence, 0);
	await keys(ep, edgeKey('lineEnd'), 'Space', 'ControlOrMeta+i');
	await type(ep, 'x');
	await keys(ep, 'Backspace', 'ControlOrMeta+i');
	await type(ep, 'y');
	await expect.poll(() => ep.bridge.getSource(), { timeout: 1500 }).toBe(TEMPLATE.sentence('y'));
});

/* ---- Where the pair goes instead ---- */

interface Shape {
	name: string;
	seed?: Kind['seed'];
	doc: string;
	path: number[];
	/** The raw offset after the run's last letter, or the line's end. */
	caret: number | 'end';
	/** The source once the run is emptied by Backspace and `x` typed. */
	expected: string;
}

const SHAPES: readonly Shape[] = [
	{
		name: 'a strike run with text after it at a line start would open a fence',
		doc: 'inline bug\n\n~~yo~~ rest\n\ntail words\n',
		path: [1],
		caret: 4,
		expected: 'inline bug\n\nx rest\n\ntail words\n'
	},
	{
		name: 'a mark run under a text line would underline it',
		seed: 'highlight-mark',
		doc: 'inline bug\n==yo==\n\ntail words\n',
		path: [0],
		caret: 15,
		expected: 'inline bug\nx\n\ntail words\n'
	},
	{
		name: 'a bold run alone in a list item would be a divider',
		doc: '- **yo**\n\ntail words\n',
		path: [0, 0, 0],
		caret: 'end',
		expected: '- x\n\ntail words\n'
	},
	{
		name: 'a bold run alone in a quote would be a divider',
		doc: '> **yo**\n\ntail words\n',
		path: [0, 0],
		caret: 'end',
		expected: '> x\n\ntail words\n'
	},
	{
		name: 'a bold run alone on the line after a hard break would be a divider',
		doc: 'inline bug\\\n**yo**\n\ntail words\n',
		path: [0],
		caret: 16,
		expected: 'inline bug\\\nx\n\ntail words\n'
	},
	{
		name: 'nested runs emptied by one press go together',
		doc: 'inline bug ***yo***\n\ntail words\n',
		path: [0],
		caret: 'end',
		expected: 'inline bug x\n\ntail words\n'
	},
	{
		name: 'a code span whose pair would open a span with the run after it',
		doc: 'inline bug `yo` and ``b``\n\ntail words\n',
		path: [0],
		caret: 14,
		expected: 'inline bug x and ``b``\n\ntail words\n'
	},
	{
		name: 'the first of two code spans keeps its pair',
		doc: 'inline bug `yo` and `b`\n\ntail words\n',
		path: [0],
		caret: 14,
		expected: 'inline bug `x` and `b`\n\ntail words\n'
	},
	{
		name: 'the second of two code spans keeps its pair',
		doc: 'inline bug `a` and `yo`\n\ntail words\n',
		path: [0],
		caret: 'end',
		expected: 'inline bug `a` and `x`\n\ntail words\n'
	}
];

for (const shape of SHAPES)
	test(`live: ${shape.name}`, async ({ page }) => {
		const r = row(
			kind(shape.seed ? 'mark ==' : 'strong **'),
			'loaded',
			'line',
			'backspace',
			'letter',
			'live',
			''
		);
		const ep = await open(page, r, shape.doc);
		if (shape.caret === 'end') {
			await ep.focusBlockAtPath(shape.path, 0);
			await keys(ep, edgeKey('lineEnd'));
		} else await ep.focusBlockAtPath(shape.path, shape.caret);
		await keys(ep, 'Backspace', 'Backspace');
		await type(ep, 'x');
		await expect.poll(() => ep.bridge.getSource(), { timeout: 1500 }).toBe(shape.expected);
	});

/* ---- The shown pair is the auto-pair's own ---- */

type PairOrigin =
	'an opener typed' | 'a typed run emptied' | 'a chord run emptied' | 'a loaded run emptied';

/** `inline bug **|**`, the caret between the stars, reached the way `origin` names. */
async function shownPair(ep: EditorPage, origin: PairOrigin): Promise<void> {
	await ep.focusBlockAtPath([0], 0);
	await keys(ep, edgeKey('lineEnd'));
	if (origin !== 'a loaded run emptied') {
		await keys(ep, 'Space');
		if (origin === 'a chord run emptied') await keys(ep, 'ControlOrMeta+b');
		await type(
			ep,
			{ 'an opener typed': '**', 'a typed run emptied': '**yo', 'a chord run emptied': 'yo' }[
				origin
			]
		);
	}
	await ep.endTypingBatch();
	if (origin !== 'an opener typed') await keys(ep, 'Backspace', 'Backspace');
	await ep.bridge.waitForSourceContains('inline bug ****');
}

const AFTER: Record<string, (ep: EditorPage) => Promise<void>> = {
	'at once': async () => {},
	'after a click away and back': async (ep) => {
		await ep.clickBlock(1);
		await ep.clickBlockAtPath([0], 13);
		await landAt(ep, ep.page, 13);
	},
	'after undo then redo': async (ep) => {
		await ep.endTypingBatch();
		await keys(ep, 'ControlOrMeta+z');
		await keys(ep, 'ControlOrMeta+Shift+z');
	}
};

const ORIGINS: readonly PairOrigin[] = [
	'an opener typed',
	'a typed run emptied',
	'a chord run emptied',
	'a loaded run emptied'
];

for (const [gesture, after] of Object.entries(AFTER))
	for (const origin of ORIGINS)
		test(`live: Backspace takes both stars of the pair ${origin} left, ${gesture}`, async ({
			page
		}) => {
			const r = row(kind('strong **'), 'loaded', 'sentence', 'backspace', 'backspace2', 'live', '');
			const loaded = origin === 'a loaded run emptied';
			const ep = await open(
				page,
				r,
				loaded ? TEMPLATE.sentence(run(r.kind, CONTENT)) : BARE.sentence
			);
			await shownPair(ep, origin);
			await after(ep);
			await keys(ep, 'Backspace');
			await type(ep, 'x');
			await expect
				.poll(() => ep.bridge.getSource(), { timeout: 1500 })
				.toBe(TEMPLATE.sentence('x'));
		});

for (const origin of ORIGINS)
	test(`live: the chord takes the pair ${origin} left`, async ({ page }) => {
		const r = row(kind('strong **'), 'loaded', 'sentence', 'backspace', 'chord', 'live', '');
		const loaded = origin === 'a loaded run emptied';
		const ep = await open(
			page,
			r,
			loaded ? TEMPLATE.sentence(run(r.kind, CONTENT)) : BARE.sentence
		);
		await shownPair(ep, origin);
		await keys(ep, 'ControlOrMeta+b');
		await type(ep, 'x');
		await expect.poll(() => ep.bridge.getSource(), { timeout: 1500 }).toBe(TEMPLATE.sentence('x'));
	});
