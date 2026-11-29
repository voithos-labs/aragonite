// @vitest-environment jsdom
// A container drawn by a Svelte component holds editable children: each row runs over the built-in
// `:::` box, which `svelteBlockView` draws. A block type's own drawing places its children through
// `ctx.children` (`plugins/blocks/container-block.svelte.test.ts`).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	blockHostAt,
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	pressKeyAt,
	surfaceAt,
	typeInto,
	type BlockLookup,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressKey } from '#lib/test/harness/settle.js';
import { directives } from '#lib/plugin.js';

const SOURCE = ':::note\nfirst\n\nsecond\n:::\n\nafter\n';

beforeEach(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	document.body.innerHTML = '';
});

// Child 0 is the box's opening line; its body children follow.
function mountBox(): MountedEditor<BlockLookup> {
	return mountEditor<BlockLookup>({ source: SOURCE, plugins: [directives] });
}

describe('a container drawn by a Svelte component', () => {
	it('mounts its children inside its box as editable blocks', async () => {
		const editor = mountBox();
		await editor.settle();
		const box = blockHostAt(editor, [0]).querySelector('.directive-block')!;
		expect(box.contains(surfaceAt(editor, [0, 1]))).toBe(true);
		expect(surfaceAt(editor, [0, 2]).textContent).toBe('second');
		expect(surfaceAt(editor, [0, 2]).getAttribute('contenteditable')).toBe('true');
	});

	it('commits typing in a child, and Ctrl+Z takes it back', async () => {
		const editor = mountBox();
		await editor.settle();
		typeInto(surfaceAt(editor, [0, 1]), 'firstX');
		await editor.settle();
		expect(editor.source()).toBe(SOURCE.replace('first', 'firstX'));
		await pressKey(surfaceAt(editor, [0, 1]), { key: 'z', ctrlKey: true });
		expect(editor.source()).toBe(SOURCE);
	});

	it('puts focus(0) in its first child, the opening line', async () => {
		const editor = mountBox();
		await editor.settle();
		editor.instance.__test.getBlockComponent([0]).focus?.(0);
		await editor.settle();
		expect(document.activeElement).toBe(surfaceAt(editor, [0, 0]));
	});

	it('hands ArrowRight at the end of its last child to the next block', async () => {
		const editor = mountBox();
		await editor.settle();
		await pressKeyAt(editor, [0, 2], 'second'.length, { key: 'ArrowRight' });
		expect(document.activeElement).toBe(surfaceAt(editor, [1]));
	});

	it('splits a child on Enter, inside the container', async () => {
		const editor = mountBox();
		await editor.settle();
		await pressKeyAt(editor, [0, 1], 'first'.length, { key: 'Enter' });
		expect(editor.source().startsWith(':::note\nfirst\n')).toBe(true);
		expect(surfaceAt(editor, [0, 3]).textContent).toBe('second');
	});
});
