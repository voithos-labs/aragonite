// @vitest-environment jsdom
// `editor.canRunCommand` through a real mount, over the ids and the handle a host reads from the
// barrel. The cross-block answer is covered in `test/schema/command-admissibility.test.ts`,
// where a painted range needs no live selection.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { TOOLBAR_COMMANDS, type EditorInstance } from '#lib';
import { takeDevWarns } from '../support/warn-gate';
import {
	installLayoutStubs,
	mountEditor,
	selectRange,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(() => installLayoutStubs());

let mounted: MountedEditor | null = null;
afterEach(async () => {
	if (mounted) await mounted.destroy();
	mounted = null;
	document.body.innerHTML = '';
});

const SOURCE = 'alpha beta\n';
const TOOLBAR_IDS = Object.values(TOOLBAR_COMMANDS);

function editorWithSelection(props = {}): EditorInstance {
	mounted = mountEditor({ source: SOURCE, ...props });
	selectRange(surfaceAt(mounted, [0]), 0, 5);
	return mounted.instance;
}

describe('the admissibility read on the instance surface', () => {
	// Live mode, the one where the link editor opens its card over a selection.
	it('admits every published toolbar id at a live selection, and the entry point agrees', () => {
		const editor = editorWithSelection({ presentationMode: 'live' });
		for (const id of TOOLBAR_IDS) expect(editor.can(id), id).toBe(true);
		expect(editor.run(TOOLBAR_COMMANDS.toggleStrong)).toBe(true);
	});

	it('declines the block-local half with focus outside, undo still admitted', () => {
		const editor = editorWithSelection();
		expect(editor.can('history.undo'), 'nothing to undo yet').toBe(false);
		editor.run(TOOLBAR_COMMANDS.toggleStrong);
		(document.activeElement as HTMLElement | null)?.blur();

		for (const id of TOOLBAR_IDS) expect(editor.can(id), id).toBe(false);
		expect(editor.can('history.undo')).toBe(true);
	});

	it('declines the whole vocabulary in reading mode', () => {
		const editor = editorWithSelection({ presentationMode: 'reading' });
		for (const id of TOOLBAR_IDS) expect(editor.can(id), id).toBe(false);
		expect(editor.can('history.undo')).toBe(false);
	});

	// A host may ask on every selection change, so the read must not spend the one-time
	// "nothing handles this id" warning a real invocation produces.
	it('declines an unknown id without dev-warning', () => {
		const editor = editorWithSelection();
		expect(editor.can('format.toggleRainbow')).toBe(false);
		expect(takeDevWarns()).toEqual([]);
	});
});
