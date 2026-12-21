// @vitest-environment jsdom
// `Editor.element` and the `focus` event: the root a plugin reads is there from its first flush and
// stays the same element after unmount, and focus is heard once as it comes in and once as it leaves.
import { afterEach, beforeAll, expect, it } from 'vitest';
import { rendered } from '#lib/rendered.js';
import { definePluginUnit, type Editor } from '#lib/schema/plugin-unit.js';
import { check } from '#lib/testing.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(() => installLayoutStubs());
afterEach(destroyMountedEditors);

function reader(read: (editor: Editor) => void) {
	return definePluginUnit({
		name: 'element-reader',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ setup: (e) => void read(e) })
	});
}

async function mounted(source = 'one\n\ntwo\n') {
	let editor: Editor | undefined;
	let atSetup: HTMLElement | undefined;
	const m = mountEditor({
		source,
		plugins: [reader((e) => ((editor = e), (atSetup = e.element)))]
	});
	await m.settle();
	return { editor: editor!, atSetup, m };
}

it("reads the editor's root in setup, the element the handle reads, and keeps it after unmount", async () => {
	const { editor, atSetup, m } = await mounted();
	expect(atSetup).toBeInstanceOf(HTMLElement);
	expect(atSetup).toBe(m.target.querySelector('.editor'));
	expect(m.instance.element).toBe(atSetup);
	await m.destroy();
	expect(editor.element).toBe(atSetup);
	expect(m.instance.element).toBe(atSetup);
});

it('hands a detached element in the headless check', async () => {
	let element: HTMLElement | undefined;
	await check(reader((e) => (element = e.element)));
	expect(element).toBeInstanceOf(HTMLElement);
	expect(element!.isConnected).toBe(false);
});

it('hears focus once coming in and once leaving, and nothing for a move between blocks', async () => {
	const { editor, m } = await mounted();
	const heard: boolean[] = [];
	editor.on('focus', (focused) => heard.push(focused));
	surfaceAt(m, [0]).focus();
	await rendered();
	surfaceAt(m, [1]).focus();
	await rendered();
	const outside = document.body.appendChild(document.createElement('button'));
	outside.focus();
	await rendered();
	await rendered();
	expect(heard).toEqual([true, false]);
	outside.remove();
});
