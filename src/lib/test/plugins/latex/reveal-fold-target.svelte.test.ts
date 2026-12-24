// @vitest-environment jsdom
// Miss-analysis: every source closed over a still document, never after an undo or `source` swap.
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { settleEditor } from '#lib/test/harness/settle.js';
import type { EditorInstance } from '#lib';
import { Editor } from '#lib/svelte.js';
import { headless } from '#lib/testing.js';
import { latex } from '#packages/latex/src/index.js';
import type { MathRenderer } from '#packages/latex/src/math-renderer.js';
import { installLayoutStubs } from '#lib/test/harness/mount-editor.svelte.js';

const stubRenderer: MathRenderer = () => ({ dom: document.createElement('span') });

const OPENED = '$$\nold\n$$\n';

let target: HTMLElement | null = null;
let instance: EditorInstance | null = null;

beforeEach(() => {
	headless();
	installLayoutStubs();
});

afterEach(async () => {
	if (instance) await unmount(instance);
	target?.remove();
	instance = null;
	target = null;
});

/** An editor whose `source` prop is live, so a case can swap the document under an open
 *  source the way a host does. */
function mountEditorWithLiveSource(initial: string) {
	const props = $state({ source: initial, plugins: [latex({ renderer: stubRenderer })] });
	target = document.createElement('div');
	document.body.appendChild(target);
	instance = mount(Editor, { target, props }) as EditorInstance;
	flushSync();
	return {
		props,
		settle: settleEditor,
		sourceEl: () => target!.querySelector<HTMLElement>('.math-block-source')
	};
}

async function reveal(editor: ReturnType<typeof mountEditorWithLiveSource>) {
	const probe = instance as unknown as {
		__test: { getBlockComponent(path: number[]): { parkCaret?(o: number): void } | null };
	};
	probe.__test.getBlockComponent([0])!.parkCaret!(0);
	await editor.settle();
	const el = editor.sourceEl();
	expect(el, 'the reveal mounted no source element').not.toBeNull();
	return el!;
}

async function revealWithDraft(
	editor: ReturnType<typeof mountEditorWithLiveSource>,
	draft: string
) {
	const el = await reveal(editor);
	el.textContent = draft;
	return el;
}

describe('a render-primary fold writes back only what its reveal measured', () => {
	// A write from elsewhere (an undo, a host's write) lands on the block before the blur arrives;
	// the blur runs with no wait after the write, before the shown source repaints.
	it('declines the fold when the document at the index moved under the open reveal', async () => {
		const editor = mountEditorWithLiveSource(OPENED);
		const el = await revealWithDraft(editor, '$$\ndraft\n$$');

		const draft = instance!.edit().replace({ from: 0, to: OPENED.length }, '$$\nrestored\n$$\n');
		const writing = draft.commit();
		el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await writing;
		await editor.settle();

		expect(instance!.doc.text).toBe('$$\nrestored\n$$\n');
	});

	it('still commits an edit made over the document the reveal opened on', async () => {
		const editor = mountEditorWithLiveSource(OPENED);
		const el = await revealWithDraft(editor, '$$\nnew\n$$');

		el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await editor.settle();

		expect(instance!.doc.text).toBe('$$\nnew\n$$\n');
	});
});

// Miss-analysis: every key-binding case pressed keys in the open source, never the rendered view.
describe('a render-primary block answers chords in either half of the swap', () => {
	it('undoes a committed edit while the folded view holds focus', async () => {
		const editor = mountEditorWithLiveSource(OPENED);
		const el = await revealWithDraft(editor, '$$\nnew\n$$');
		el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await editor.settle();
		expect(instance!.doc.text).toBe('$$\nnew\n$$\n');

		const rendered = target!.querySelector<HTMLElement>('.math-block-render');
		expect(rendered, 'the block did not fold back to its rendered view').not.toBeNull();
		rendered!.focus();
		rendered!.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })
		);
		await editor.settle();

		expect(instance!.doc.text).toBe(OPENED);
	});
});

// Miss-analysis: each case under an open source changed that block's own bytes, and none wrote
// elsewhere, which redraws the block too.
describe('what refills an open source', () => {
	const DOC = `${OPENED}\nafter\n`;
	const HALF = '$$\nhalf typed\n$$';

	it('is not a write elsewhere, which leaves its block’s bytes as they were', async () => {
		const editor = mountEditorWithLiveSource(DOC);
		await revealWithDraft(editor, HALF);
		instance!.applyChanges([{ from: DOC.length - 1, to: DOC.length - 1, insert: '!' }]);
		await editor.settle();
		expect(editor.sourceEl()!.textContent).toBe(HALF);
	});

	it('is a write to its own bytes, an undo of the person’s own among them', async () => {
		const editor = mountEditorWithLiveSource(DOC);
		await instance!.edit().replace({ from: 3, to: 6 }, 'new').commit();
		await editor.settle();
		await revealWithDraft(editor, '$$\nnew\n$$');
		instance!.applyChanges([{ from: 3, to: 3, insert: 'their ' }]);
		await editor.settle();
		expect(editor.sourceEl()!.textContent).toBe('$$\ntheir new\n$$');
		instance!.run('history.undo');
		await editor.settle();
		expect(editor.sourceEl()!.textContent).toBe('$$\ntheir old\n$$');
	});

	it.each([
		[
			'a blur',
			(el: HTMLElement) => el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
		],
		[
			'a mode change',
			() => {
				instance!.setMode('reading');
				instance!.setMode('live');
			}
		]
	])('is opening it again after %s wrote it and a peer wrote in it', async (_, leave) => {
		const editor = mountEditorWithLiveSource(DOC);
		leave(await revealWithDraft(editor, HALF));
		await editor.settle();
		expect(instance!.doc.text).toBe(`${HALF}\n\nafter\n`);
		instance!.applyChanges([{ from: 3, to: 3, insert: 'their ' }]);
		await editor.settle();
		expect((await reveal(editor)).textContent).toBe('$$\ntheir half typed\n$$');
	});
});
