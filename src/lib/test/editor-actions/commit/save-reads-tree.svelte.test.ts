// @vitest-environment jsdom
// G1.219 at the host: `doc.text`, the text a host saves, is the tree's even where the kept record
// holds other bytes, and the mismatch is reported.
// Miss-analysis: the vouch's save row read the record's own `saved()`; when `getSource()` gave way
// to `doc.text`, no row asked which of the two the successor read.
import { afterEach, beforeAll, expect, it } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import type { EditorError } from '#lib/editor-events.js';
import { allowDevWarns } from '../../support/warn-gate';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const SOURCE = Array.from({ length: 12 }, (_, i) => `line ${i}\n`).join('\n');

it('doc.text reads the tree after a write the kept record missed, and says so', async () => {
	const m = mountEditor({ source: SOURCE });
	await m.settle();
	const errors: EditorError[] = [];
	m.instance.__test.getEventChannel().on('error', (error) => errors.push(error));
	void m.instance.__test.keptSource();
	// A block written with no write announcing it, then a write elsewhere that the record follows.
	const tree = m.instance.__test.getDocument();
	tree.children[2].raw = 'LINE 2\n';
	const at = SOURCE.indexOf('line 10');
	expect(
		await m.instance
			.edit()
			.replace({ from: at, to: at + 1 }, 'Q')
			.commit()
	).toEqual({
		ok: true
	});
	await m.settle();

	expect(m.instance.doc.text).toBe(serialize(tree));
	expect(m.instance.doc.text).toContain('LINE 2\n');
	expect(errors.length).toBeGreaterThan(0);
	allowDevWarns(['invariant:kept-starts-current']);
});
