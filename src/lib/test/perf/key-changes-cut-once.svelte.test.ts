// @vitest-environment jsdom
// G4.512: a typed key is cut to its smallest changes once, however many read them: an `edit`
// listener, a pin and the undo trails a peer's write starts.
// Miss-analysis: the followers' row counted the followers alone, and no row held one with a listener.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorInstance } from '#lib/editor-props.js';
import { changeCuts } from '#lib/perf/instruments.js';
import { insertBy } from '#lib/test/harness/insertion-routes.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const listen = (editor: EditorInstance) => void editor.on('edit', (info) => void info.changes);
const pin = (editor: EditorInstance) =>
	void editor.view.pin(globalThis.document.createElement('span'), 1);
const trail = (editor: EditorInstance) =>
	void editor.applyChanges([{ from: 0, to: 0, insert: 'P' }]);

describe('G4.512 the cuts of one typed key', () => {
	it.each([
		{ name: 'nobody reads', readers: [], cuts: 0 },
		{ name: 'an edit listener reads', readers: [listen], cuts: 1 },
		{ name: 'a pin follows', readers: [pin], cuts: 1 },
		{ name: 'a listener, a pin and a trail read', readers: [listen, pin, trail], cuts: 1 }
	])('$name: $cuts', async ({ readers, cuts }) => {
		const editor = await mountSettled({
			source: 'one\n\ntwo\n\nthree\n',
			presentationMode: 'source'
		});
		for (const read of readers) read(editor.instance as unknown as EditorInstance);
		await editor.settle();
		placeCaret(surfaceAt(editor, [1]), 2);
		await editor.settle();
		changeCuts.pairsTrimmed = 0;
		await insertBy('hardware key', surfaceAt(editor, [1]), 'x');
		await editor.settle();
		expect(editor.source()).toContain('twxo');
		expect(changeCuts.pairsTrimmed).toBe(cuts);
	});
});
