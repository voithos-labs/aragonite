// @vitest-environment jsdom
// A marker finished by the space already in front of the line takes the caret past itself, and the
// next key still goes on from the text typed: the document holds what was typed, then the line.
// Miss-analysis: every typed marker stood in front of a letter or in an empty line, where the text's
// end and the caret are the same byte.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { insertBy, type InsertionRoute } from '#lib/test/harness/insertion-routes.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	endTypingBatchesForTests,
	holdTypingPausesForTests,
	releaseTypingPausesForTests
} from '#lib/editor-actions/commit/text-batch.js';

/** How often the run's own code asked for the document's bytes, and how many runs it kept. */
const asked = vi.hoisted(() => ({ bytes: 0, kept: 0 }));

vi.mock('#lib/editor-actions/commit/typed-run-write.js', async (original) => {
	const real = await original<typeof import('#lib/editor-actions/commit/typed-run-write.js')>();
	const createTypedRuns: typeof real.createTypedRuns = (deps, controller, onKept) => {
		const bytes = new Proxy(deps.bytes, {
			get(target, name, self) {
				asked.bytes++;
				return Reflect.get(target, name, self);
			}
		});
		const counted = Object.create(deps, { bytes: { value: bytes } }) as typeof deps;
		return real.createTypedRuns(counted, controller, () => {
			asked.kept++;
			onKept();
		});
	};
	return { ...real, createTypedRuns };
});

beforeAll(installLayoutStubs);
beforeEach(() => {
	holdTypingPausesForTests();
	Object.assign(asked, { bytes: 0, kept: 0 });
});
afterEach(async () => {
	releaseTypingPausesForTests();
	await destroyMountedEditors();
});

async function editorAt(source: string, path: number[], offset: number) {
	const editor = await mountSettled({ source, presentationMode: 'source' });
	placeCaret(surfaceAt(editor, path), offset);
	await editor.settle();
	return editor;
}

/** `text` typed key by key wherever each key before left the caret. */
async function type(editor: MountedEditor, text: string): Promise<void> {
	for (const key of text) {
		await insertBy('hardware key', document.activeElement as HTMLElement, key);
		await editor.settle();
	}
}

describe('text typed on from a marker it finished', () => {
	it.each([
		['- A', '- A here\n'],
		['1.5', '1.5 here\n'],
		['> A', '> A here\n'],
		['- [ ] A', '- [ ] A here\n'],
		['* A', '* A here\n']
	])('%s in front of a space', async (text, source) => {
		const editor = await editorAt(' here\n', [0], 0);
		await type(editor, text);
		expect(editor.source()).toBe(source);
	});

	it.each<InsertionRoute>([
		'hardware key',
		'soft key',
		'soft key after an unnamed keydown',
		'composition'
	])('by %s', async (route) => {
		const editor = await editorAt(' here\n', [0], 0);
		await insertBy(route, document.activeElement as HTMLElement, '-');
		await editor.settle();
		await insertBy(route, document.activeElement as HTMLElement, '日');
		await editor.settle();
		expect(editor.source()).toBe('-日 here\n');
	});

	it('puts back the blank lines a list joined on either side took', async () => {
		const below = await editorAt('- a\n\n here\n', [1], 0);
		await type(below, '-5');
		expect(below.source()).toBe('- a\n\n-5 here\n');

		const above = await editorAt(' here\n\n- z\n', [0], 0);
		await type(above, '-5');
		expect(above.source()).toBe('-5 here\n\n- z\n');
	});

	it('keeps a number the list above counted on from its own', async () => {
		const editor = await editorAt('1. a\n2. b\n\n here\n', [1], 0);
		await type(editor, '1.5');
		expect(editor.source()).toBe('1. a\n2. b\n\n1.5 here\n');
	});

	it('goes on from a space that indents the line into the item above', async () => {
		const editor = await editorAt('- a\n\n here\n', [1], 0);
		await type(editor, ' x');
		expect(editor.source()).toBe('- a\n\n x here\n');
	});

	it('ends at another editor’s write, wherever it lands', async () => {
		const editor = await editorAt('top\n\n here\n', [1], 0);
		await type(editor, '-');
		editor.instance.applyChanges([{ from: 0, to: 0, insert: 'P' }]);
		await editor.settle();
		await type(editor, 'x');
		expect(editor.source()).toBe('Ptop\n\n- xhere\n');
	});
});

describe('the undo steps of a run', () => {
	async function undone(pause: boolean): Promise<string> {
		const editor = await editorAt(' here\n', [0], 0);
		await type(editor, '-');
		if (pause) endTypingBatchesForTests();
		await type(editor, '5');
		expect(editor.source()).toBe('-5 here\n');
		editor.instance.run('history.undo');
		await editor.settle();
		return editor.source();
	}

	it('are one for keys typed in one go', async () => {
		expect(await undone(false)).toBe(' here\n');
	});

	// The key after the run opens an entry of its own, as it does after any marker.
	it.each([
		['- A', 1],
		['- Ab', 2],
		['1.5', 1],
		['- [ ] A', 2]
	])('take back %s in %i', async (text, steps) => {
		const editor = await editorAt(' here\n', [0], 0);
		await type(editor, text);
		let taken = 0;
		for (; taken < 5 && editor.source() !== ' here\n'; taken++) {
			editor.instance.run('history.undo');
			await editor.settle();
		}
		expect(taken).toBe(steps);
	});

	it('are split by a pause, as any typing is', async () => {
		expect(await undone(true)).toBe('- here\n');
	});
});

describe('what a key pays for the run', () => {
	it.each([
		['a letter in a line', 'one two\n', [0], 2, 'x'],
		['a letter before a line', 'one\n', [0], 0, 'x'],
		['a letter in front of a space', 'one two\n', [0], 3, 'x'],
		['a letter in a list item', '- one two\n', [0, 0, 0], 3, 'x'],
		['a marker in front of a letter', 'here\n', [0], 0, '- ']
	])('%s reads no document bytes and keeps nothing', async (_name, source, path, offset, key) => {
		const editor = await editorAt(source as string, path as number[], offset as number);
		await type(editor, key as string);
		expect(asked).toEqual({ bytes: 0, kept: 0 });
	});

	it('a marker that leaves the caret at the text’s end keeps nothing', async () => {
		const editor = await editorAt('*here*\n', [0], 0);
		await type(editor, '- ');
		expect(editor.source()).toBe('- *here*\n');
		expect(asked.bytes).toBeGreaterThan(0);
		expect(asked.kept).toBe(0);
	});

	it('a run is let go once a key lands the caret at its end', async () => {
		const editor = await editorAt(' here\n', [0], 0);
		await type(editor, '-');
		expect(asked.kept).toBe(1);
		await type(editor, '5');
		asked.bytes = 0;
		await type(editor, 'x');
		expect(editor.source()).toBe('-5x here\n');
		expect(asked).toEqual({ bytes: 0, kept: 1 });
	});
});
