// @vitest-environment jsdom
// Miss-analysis: every parking test asked where focus went and none asked where the caret went
// with it, so a drag that left focus in text and wrote the caret into a rule passed.
import { afterEach, describe, expect, it } from 'vitest';
import { checkRangeCaretInFocus } from '#lib/invariants/range-caret-in-focus.js';

afterEach(() => {
	document.body.replaceChildren();
	window.getSelection()?.removeAllRanges();
});

/** A paragraph's editable, a rule with no text, the held-range input and a toolbar button. */
function mount() {
	const root = document.createElement('div');
	root.innerHTML =
		'<div contenteditable="true">alpha</div><div><hr></div>' +
		'<div contenteditable="true" data-whole-block-input></div><button>B</button>';
	document.body.append(root);
	const [text, rule, input, button] = Array.from(root.children) as HTMLElement[];
	return { root, text, rule, input, button };
}

function caretIn(node: Node): void {
	window.getSelection()?.collapse(node, 0);
}

describe('a held range keeps the caret in the editable that has focus (G1.279)', () => {
	it('fires for focus in text with the caret written into a rule', () => {
		const { root, text, rule, input } = mount();
		text.focus();
		caretIn(rule);
		expect(checkRangeCaretInFocus(root, input, true, false)?.code).toBe(
			'range-caret-outside-focus'
		);
	});

	it.each([
		['the text that has focus', (m: ReturnType<typeof mount>) => m.text],
		['the held-range input that has focus', (m: ReturnType<typeof mount>) => m.input]
	])('holds for the caret in %s', (_name, pick) => {
		const m = mount();
		pick(m).focus();
		caretIn(pick(m));
		expect(checkRangeCaretInFocus(m.root, m.input, true, false)).toBeNull();
	});

	it('fires for the held-range input focused with the caret elsewhere', () => {
		const { root, rule, input } = mount();
		input.focus();
		caretIn(rule);
		expect(checkRangeCaretInFocus(root, input, true, false)).not.toBeNull();
	});

	it('asks nothing with no range, in reading mode, or with focus on chrome', () => {
		const { root, text, rule, input, button } = mount();
		text.focus();
		caretIn(rule);
		expect(checkRangeCaretInFocus(root, input, false, false)).toBeNull();
		expect(checkRangeCaretInFocus(root, input, true, true)).toBeNull();
		button.focus();
		expect(checkRangeCaretInFocus(root, input, true, false)).toBeNull();
	});
});
