// @vitest-environment jsdom
// `Editor.id`: one per mounted editor, the value the host's handle reads, so a plugin keying its
// per-editor state on it never mixes two editors up.
import { afterEach, beforeAll, expect, it } from 'vitest';
import { definePluginUnit, type Editor } from '#lib/schema/plugin-unit.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(() => installLayoutStubs());
afterEach(destroyMountedEditors);

async function mounted() {
	let editor: Editor | undefined;
	const reader = definePluginUnit({
		name: 'id-reader',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ setup: (e) => void (editor = e) })
	});
	const m = mountEditor({ source: 'a\n', plugins: [reader] });
	await m.settle();
	return { editor: editor!, m };
}

it('gives each editor its own id, the one its handle reads', async () => {
	const first = await mounted();
	const second = await mounted();
	expect(first.editor.id).toBe(first.m.instance.id);
	expect(second.editor.id).toBe(second.m.instance.id);
	expect(first.editor.id).not.toBe(second.editor.id);
	expect(first.editor.id).toMatch(/\S/);
});
