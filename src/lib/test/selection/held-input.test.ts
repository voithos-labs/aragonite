// @vitest-environment jsdom
// Miss-analysis: only an insert was claimed for a selection the editor holds, and no test sent it a
// delete or a break with no key, so a soft keyboard's Backspace edited at the hidden caret.
import { describe, it, expect } from 'vitest';
import { aimsAtSpan, heldInputOf } from '#lib/selection/held-input.js';
import { fingerPress } from '#lib/selection/pointer-gesture.js';
import { serialize } from '#lib/core/serializer.js';
import { makeEnv, makeHandlers, selectAcross } from './cross-block/typed-char-env';

const input = (inputType: string, init: InputEventInit = {}) =>
	new InputEvent('beforeinput', { inputType, cancelable: true, ...init });

describe('what an input asks of a selection the editor holds', () => {
	it.each([
		['insertText', { data: 'Z' }, { kind: 'text', text: 'Z' }],
		['deleteContentBackward', {}, { kind: 'delete', direction: 'backward' }],
		['deleteWordBackward', {}, { kind: 'delete', direction: 'backward' }],
		['deleteContentForward', {}, { kind: 'delete', direction: 'forward' }],
		['deleteContent', {}, { kind: 'delete', direction: 'backward' }],
		['insertLineBreak', {}, { kind: 'break', paragraph: false }],
		['insertParagraph', {}, { kind: 'break', paragraph: true }],
		['insertReplacementText', { data: 'word' }, { kind: 'other' }],
		['formatBold', {}, { kind: 'other' }]
	])('%s is the selection’s', (inputType, init, asked) => {
		expect(heldInputOf(input(inputType, init), () => true)).toEqual(asked);
	});

	it.each([
		['an IME’s run', 'insertCompositionText', {}],
		['text sent inside a composition', 'insertText', { data: 'Z', isComposing: true }],
		['undo', 'historyUndo', {}],
		['a paste', 'insertFromPaste', {}],
		['a drop', 'insertFromDrop', {}],
		['the delete half of a cut', 'deleteByCut', {}],
		['the delete half of a drag', 'deleteByDrag', {}]
	])('%s is not', (_name, inputType, init) => {
		expect(heldInputOf(input(inputType, init), () => true)).toBeNull();
	});
});

describe('input with no key over a range across blocks', () => {
	it.each(['deleteContentBackward', 'deleteContentForward', 'insertLineBreak', 'insertParagraph'])(
		'%s is claimed, and prevented',
		async (inputType) => {
			const env = makeEnv('hello\n\nworld\n');
			selectAcross(env.selectionState, [0], [1]);
			const handlers = makeHandlers(env, [0]);
			const e = input(inputType);
			expect(handlers.claimsBeforeInput(e)).toBe(true);
			void handlers.handleBeforeInput(e);
			expect(e.defaultPrevented).toBe(true);
		}
	);

	it.each(['deleteContentBackward', 'deleteContentForward'])(
		'%s removes the range and nothing beside it',
		async (inputType) => {
			const env = makeEnv('hello\n\nworld\n\nlast\n');
			env.selectionState.enterCrossBlock({ path: [0], offset: 2 }, { path: [1], offset: 3 });
			await makeHandlers(env, [0]).handleBeforeInput(input(inputType));
			expect(serialize(env.deps.doc)).toBe('held\n\nlast\n');
			expect(env.selectionState.ownsRange).toBe(false);
		}
	);

	// Miss-analysis: a replacement under a range was left to the block, which wrote it while the
	// range stood (G1.174 fired), and the one row about it pinned that it was left alone.
	it.each(['insertReplacementText', 'formatBold'])(
		'%s is refused: nothing is written and the range stands',
		async (inputType) => {
			const source = 'hello\n\nworld\n';
			const env = makeEnv(source);
			selectAcross(env.selectionState, [0], [1]);
			const handlers = makeHandlers(env, [0]);
			const e = input(inputType, { data: 'word' });
			expect(handlers.claimsBeforeInput(e)).toBe(true);
			expect(await handlers.handleBeforeInput(e)).toBe(true);
			expect(e.defaultPrevented).toBe(true);
			expect(serialize(env.deps.doc)).toBe(source);
			expect(env.selectionState.ownsRange).toBe(true);
		}
	);

	it.each(['insertFromPaste', 'historyUndo', 'insertCompositionText'])(
		'%s is left to its own route',
		(inputType) => {
			const env = makeEnv('hello\n\nworld\n');
			selectAcross(env.selectionState, [0], [1]);
			expect(makeHandlers(env, [0]).claimsBeforeInput(input(inputType))).toBe(false);
		}
	);

	it('nothing is claimed with no range held', () => {
		const env = makeEnv('hello\n\nworld\n');
		expect(makeHandlers(env, [0]).claimsBeforeInput(input('deleteContentBackward'))).toBe(false);
	});
});

// Miss-analysis: every input row here aimed at the selection, and none sent what a soft keyboard
// sends for a suggestion tapped over a long-pressed word: a delete aimed past the word.
describe('an input a keyboard aims past the selection is its own edit', () => {
	const order = (a: number, b: number) => a - b;
	const word = { start: 0, end: 5 };

	it.each([
		['a Backspace at the caret parked at the end', 3, 5, 'backward', true],
		['text collapsed at the end', 5, 5, null, true],
		['a Backspace at a caret parked at the start', -1, 0, 'backward', true],
		['a Delete at the caret parked at the end', 5, 6, 'forward', true],
		['a Delete over a hidden closing marker after the end', 7, 8, 'forward', true],
		['a Backspace over a hidden opening marker before the start', -3, -2, 'backward', true],
		['the word as typed: the space after it', 5, 6, 'backward', false],
		['a correction: the word less its first letter, and the space', 1, 6, 'backward', false],
		['text placed after the word', 6, 6, null, false],
		['text over the word before it', -3, 0, null, false]
	] as const)('%s', (_name, from, to, toward, onSelection) => {
		expect(aimsAtSpan(from, to, word, order, toward)).toBe(onSelection);
	});

	it('reads any input aimed past the selection as elsewhere, and one aimed at it as the key', () => {
		const e = input('deleteContentBackward');
		Object.defineProperty(e, 'getTargetRanges', { value: () => [{} as StaticRange] });
		expect(heldInputOf(e, () => false)).toEqual({ kind: 'elsewhere' });
		expect(heldInputOf(e, () => true)).toEqual({ kind: 'delete', direction: 'backward' });
	});

	/** `text` laid out as one paragraph per block, the way the dispatch reads a target's place. */
	function blocksOf(...texts: string[]) {
		const root = document.createElement('div');
		for (const [i, text] of texts.entries()) {
			const wrapper = document.createElement('div');
			wrapper.setAttribute('data-block-path', `[${i}]`);
			const content = document.createElement('div');
			content.textContent = text;
			wrapper.append(content);
			root.append(wrapper);
		}
		const at = (block: number, offset: number) =>
			[root.children[block].firstChild!.firstChild!, offset] as const;
		return { root, at };
	}

	/** An input whose target runs from `from` to `to` in block 0. */
	function aimed(
		inputType: string,
		from: number,
		to: number,
		root: ReturnType<typeof blocksOf>,
		data?: string
	) {
		const e = input(inputType, data === undefined ? {} : { data });
		const [startContainer, startOffset] = root.at(0, from);
		const [endContainer, endOffset] = root.at(0, to);
		const target = new StaticRange({ startContainer, startOffset, endContainer, endOffset });
		Object.defineProperty(e, 'getTargetRanges', { value: () => [target] });
		return e;
	}

	function heldWord(source: string, start: number, end: number) {
		const env = makeEnv(source);
		const finger = fingerPress({ pointerType: 'touch', pointerId: 1 })!;
		env.selectionState.ownBlockRange(
			{ path: [0], offset: start },
			{ path: [0], offset: end },
			finger
		);
		const dom = blocksOf(source.split('\n\n')[0]);
		return { env, dom, handlers: makeHandlers(env, [0], { editorRoot: dom.root }) };
	}

	it.each([
		['the word as typed', 5, 6],
		['a correction', 1, 6]
	])('%s ends the range and is left to the block', (_name, from, to) => {
		const { env, dom, handlers } = heldWord('wrold beta\n\ngamma\n', 0, 5);
		const e = aimed('deleteContentBackward', from, to, dom);
		expect(handlers.claimsBeforeInput(e)).toBe(false);
		expect(env.selectionState.ownsRange).toBe(false);
		expect(serialize(env.deps.doc)).toBe('wrold beta\n\ngamma\n');
	});

	it('a Backspace aimed inside the word removes the word', async () => {
		const { env, dom, handlers } = heldWord('alpha beta gamma\n\ndelta\n', 6, 10);
		const e = aimed('deleteContentBackward', 9, 10, dom);
		expect(handlers.claimsBeforeInput(e)).toBe(true);
		await handlers.handleBeforeInput(e);
		expect(serialize(env.deps.doc)).toBe('alpha  gamma\n\ndelta\n');
	});

	// Miss-analysis: the device's four rows were all backward or text, so no row sent a forward
	// delete from the caret parked at the word's end, which read as aimed past the word.
	it('a forward delete from the caret parked at the word’s end removes the word', async () => {
		const { env, dom, handlers } = heldWord('alpha beta\n\ngamma\n', 0, 5);
		const e = aimed('deleteContentForward', 5, 6, dom);
		expect(handlers.claimsBeforeInput(e)).toBe(true);
		await handlers.handleBeforeInput(e);
		expect(serialize(env.deps.doc)).toBe(' beta\n\ngamma\n');
	});

	it('a replacement aimed past the word is refused and the range stands', async () => {
		const { env, dom, handlers } = heldWord('wrold beta\n\ngamma\n', 0, 5);
		const e = aimed('insertReplacementText', 6, 10, dom, 'bets');
		expect(handlers.claimsBeforeInput(e)).toBe(true);
		await handlers.handleBeforeInput(e);
		expect(e.defaultPrevented).toBe(true);
		expect(serialize(env.deps.doc)).toBe('wrold beta\n\ngamma\n');
		expect(env.selectionState.ownsRange).toBe(true);
	});

	it('a clipboard entry aimed at the word’s end replaces the word', async () => {
		const { env, dom, handlers } = heldWord('alpha beta\n\ngamma delta\n', 0, 5);
		const e = aimed('insertText', 5, 5, dom, 'gamma');
		expect(handlers.claimsBeforeInput(e)).toBe(true);
		await handlers.handleBeforeInput(e);
		expect(serialize(env.deps.doc)).toBe('gamma beta\n\ngamma delta\n');
	});
});
