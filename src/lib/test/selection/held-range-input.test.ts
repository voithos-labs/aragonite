// @vitest-environment jsdom
// A range with no text at either end parks focus in the editor's one hidden input, outside every
// block, and text that arrives there with no key (a soft keyboard's letter, an IME commit) is
// written over the range as a typed key's is.
// Miss-analysis: the whole-block tests focused a block's own proxy, and no test held a block with
// no text as a range, where focus went to the root and such text reached nothing.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarns } from '../support/warn-gate';

beforeAll(() => {
	installLayoutStubs();
});
afterEach(async () => {
	await destroyMountedEditors();
	document.body.innerHTML = '';
});

const SOURCE = 'alpha\n\n---\n\nomega\n';

async function holdRule(mode: 'source' | 'reading' = 'source'): Promise<MountedEditor> {
	const editor = mountEditor({ source: SOURCE, presentationMode: mode });
	await editor.instance.__test.setPathSelection({
		anchor: { path: [1], offset: 0 },
		focus: { path: [1], offset: 3 }
	});
	await editor.settle();
	return editor;
}

function focusedInput(): HTMLElement {
	const input = document.activeElement as HTMLElement;
	expect(input.hasAttribute('data-whole-block-input')).toBe(true);
	return input;
}

function insertText(input: HTMLElement, data: string): InputEvent {
	const event = new InputEvent('beforeinput', {
		bubbles: true,
		cancelable: true,
		inputType: 'insertText',
		data
	});
	input.dispatchEvent(event);
	return event;
}

function compose(input: HTMLElement, text: string): void {
	input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
	input.textContent = text;
	input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: text }));
}

describe('the held-range input', () => {
	it('takes focus for a rule held whole, in the root and outside every block', async () => {
		const editor = await holdRule();
		const input = focusedInput();
		expect(input.parentElement?.classList.contains('editor')).toBe(true);
		expect(input.getAttribute('contenteditable')).toBe('true');
		expect(input.getAttribute('aria-label')).toBe('Divider');
		expect(editor.source()).toBe(SOURCE);
	});

	it("writes a soft keyboard's letter over the range at its beforeinput", async () => {
		const editor = await holdRule();
		const event = insertText(focusedInput(), 'Q');
		await editor.settle();
		expect(event.defaultPrevented).toBe(true);
		expect(editor.source()).toBe('alpha\n\nQ\n\nomega\n');
	});

	it('writes a composition once, at its end, and nothing at its start', async () => {
		const editor = await holdRule();
		const input = focusedInput();
		input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		await editor.settle();
		expect(editor.source()).toBe(SOURCE);
		input.textContent = 'か';
		input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'か' }));
		await editor.settle();
		expect(editor.source()).toBe('alpha\n\nか\n\nomega\n');
		expect(input.textContent).toBe('');
	});

	it('writes nothing for an abandoned composition and keeps the range', async () => {
		const editor = await holdRule();
		const input = focusedInput();
		compose(input, '');
		await editor.settle();
		expect(editor.source()).toBe(SOURCE);
		expect(editor.instance.__test.getPathSelection()).toEqual({
			anchor: { path: [1], offset: 0 },
			focus: { path: [1], offset: 3 }
		});
		expect(document.activeElement).toBe(input);
	});

	it('is inert in reading mode and writes nothing', async () => {
		const editor = await holdRule('reading');
		const input = focusedInput();
		expect(input.getAttribute('contenteditable')).toBe('false');
		insertText(input, 'Q');
		await editor.settle();
		expect(editor.source()).toBe(SOURCE);
	});

	it('gives focus back to the root when the range goes without a landing, and goes inert', async () => {
		const editor = await holdRule();
		const input = focusedInput();
		editor.props.source = 'other\n';
		await editor.settle();
		expect(document.activeElement?.classList.contains('editor')).toBe(true);
		expect(input.getAttribute('contenteditable')).toBe('false');
		expect(input.hasAttribute('role')).toBe(false);
	});

	// Miss-analysis: the dropped-composition rows ran on hosts that open a paragraph, so no row
	// pressed a key after a drop over a range, where the root would write the key a second time.
	it('writes a dropped composition and the key that showed the drop once', async () => {
		const editor = await holdRule();
		const input = focusedInput();
		input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		input.textContent = 'か';
		const key = new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true });
		input.dispatchEvent(key);
		await editor.settle();
		expect(key.defaultPrevented).toBe(true);
		expect(editor.source()).toBe('alpha\n\nかx\n\nomega\n');
		expect(takeDevWarns().map((w) => w.tag)).toEqual(['composition']);
	});

	// Miss-analysis: the Enter after a drop was spent here on purpose, and the only row pressed a
	// letter, so nothing compared it with the Enter that typing the same text keeps.
	it('runs the Enter that showed a drop where the composed text landed', async () => {
		const editor = await holdRule();
		const input = focusedInput();
		input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		input.textContent = 'か';
		const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
		input.dispatchEvent(key);
		await editor.settle();
		expect(key.defaultPrevented).toBe(true);
		expect(editor.source()).toBe('alpha\n\nか\n\n\nomega\n');
		expect(takeDevWarns().map((w) => w.tag)).toEqual(['composition']);
	});
});
