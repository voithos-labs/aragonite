// @vitest-environment jsdom
// Typing's `edit` fires at the keystroke, so an editor that unmounts mid-batch has nothing left to
// report: its pause timer must fire nothing and schedule nothing for the document it tore down.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { flushSync } from 'svelte';
import { rendered } from '#lib/rendered.js';
import {
	installLayoutStubs,
	mountEditor,
	destroyMountedEditors,
	typeInFirstBlock
} from '#lib/test/harness/mount-editor.svelte.js';
import { UNDO_DEBOUNCE_MS } from '#lib/editor-actions/commit/text-batch.js';
import type { EditEvent } from '#lib/editor-events.js';
import { definePlugin } from '#lib/plugin.js';

beforeAll(installLayoutStubs);
afterEach(() => {
	void destroyMountedEditors();
	vi.useRealTimers();
});

/** Keeps the text of each block a plugin's paint is asked about. */
function painter(asked: string[]) {
	return definePlugin({
		name: 'probe',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ paint: (block) => (asked.push(block.text), []) })
	});
}

function mountTracking(source: string, asked: string[] = []) {
	const mounted = mountEditor({ source, plugins: [painter(asked)] });
	const inputs: EditEvent[] = [];
	mounted.instance.__test.getEventChannel().on('edit', (e) => {
		if (e.op === 'input') inputs.push(e);
	});
	return { ...mounted, inputs };
}

describe('an editor unmounted inside the typing pause', () => {
	// A paint asked at teardown would read a getter closed over dead state.
	it('asks no paint of the document it just tore down', async () => {
		const provided: string[] = [];
		const { target, inputs } = mountTracking('alpha\n\nbeta\n', provided);
		vi.useFakeTimers();

		typeInFirstBlock(target, 'alpha!');
		await rendered();
		const providedBeforeTeardown = provided.length;
		expect(provided, 'the paint was never asked about the typing').toContain('alpha!\n');

		void destroyMountedEditors();
		flushSync();
		await rendered();
		await rendered();
		vi.advanceTimersByTime(UNDO_DEBOUNCE_MS + 50);
		await rendered();
		await rendered();

		expect(inputs).toHaveLength(1);
		expect(provided).toHaveLength(providedBeforeTeardown);
	});

	it('fires no input edit after the editor unmounts', async () => {
		const { target, inputs } = mountTracking('alpha\n\nbeta\n');
		vi.useFakeTimers();

		typeInFirstBlock(target, 'alpha!');
		await rendered();

		expect(inputs).toHaveLength(1);

		void destroyMountedEditors();
		flushSync();
		vi.advanceTimersByTime(UNDO_DEBOUNCE_MS + 50);

		expect(inputs).toHaveLength(1);
	});
});
