// A place held in a list item or a quote, through the keystrokes typed at it while a paste waits.
// Open gap, pinned as it stands: a keystroke inside a container records no caret, so a letter equal
// to the one after the place lands behind the paste, and one typed between two copies is refused.
// When the drafts' record learns a container keystroke's caret, these rows go red: rewrite them.
import { describe, expect, it } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import { createPasteCoordinator } from '#lib/editor-actions/paste-coordinator.js';
import { makeTopHarness } from '#lib/test/harness/editor-actions.js';
import { draftRegistryOver } from '#lib/test/harness/drafts.js';

/** Where a point held at raw `caret` of the block at `path` in `source` stands after `keys` are
 *  typed there, one write a key as a keystroke makes; null where it was lost. */
async function heldThrough(source: string, path: number[], caret: number, keys: string) {
	const h = makeTopHarness(source);
	const drafts = draftRegistryOver(h);
	h.deps.drafts = drafts;
	const at = h.deps.bytes.layout().byteOf(path, caret)!;
	const held = drafts.edit(undefined, { from: at, to: at });
	const typing = createPasteCoordinator(h.deps, h.controller);
	let offset = caret;
	for (const key of keys) {
		let node = h.deps.doc.children[path[0]];
		for (const i of path.slice(1)) node = node.children![i];
		const raw = node.raw.slice(0, offset) + key + node.raw.slice(offset);
		await typing.writeAsTyped(path, raw, offset, ++offset, { kind: 'input' });
	}
	const now = held.now({ from: at, to: at });
	const text = serialize(h.deps.doc);
	return now && text.slice(0, now.from) + '<image>' + text.slice(now.from);
}

describe('a held place through keys typed at it', () => {
	it('lands after the typed letters at top level, the keystroke placing them', async () => {
		expect(await heldThrough('alpha beta\n', [0], 6, 'b')).toBe('alpha b<image>beta\n');
	});

	it('lands after the typed letters in a list item and a quote', async () => {
		expect(await heldThrough('- alpha beta\n', [0, 0, 0], 6, 'hello')).toBe(
			'- alpha hello<image>beta\n'
		);
		expect(await heldThrough('> alpha beta\n', [0, 0], 6, 'QQQ')).toBe('> alpha QQQ<image>beta\n');
	});

	it('in a list item, lands behind a letter equal to the one after it (the open gap)', async () => {
		expect(await heldThrough('- alpha beta\n', [0, 0, 0], 6, 'b')).toBe('- alpha <image>bbeta\n');
	});

	it('in a list item, is lost to a letter typed between two copies of it (the open gap)', async () => {
		expect(await heldThrough('- hello world\n', [0, 0, 0], 3, 'l')).toBeNull();
	});
});
