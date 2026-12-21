// @vitest-environment jsdom
// G1.347: an `edit`'s changes over the gestures a peer meets most are cut to the bytes that differ,
// split no pair, and a write that knows its own changes reports each of them, covering no byte
// that did not change. Every route of `WRITE_ROUTES` holds the first two laws.
// Miss-analysis: `changes` was one run over whole top-level blocks, and no row read past "applies".
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { definePluginUnit } from '#lib/schema/plugin-unit.js';
import type { Change } from '#lib/editor-events.js';
import { serialize } from '#lib/core/serializer.js';
import { changedBytes, trimmedChange, type ByteChange } from '#lib/tree-operations/byte-changes.js';
import { createEditChanges } from '#lib/editor-actions/commit/edit-changes.js';
import type { EditorActionsDeps } from '#lib/editor-actions/deps.js';
import { createUndoController } from '#lib/editor-actions/commit/undo-controller.js';
import { heldSpan, dropThroughCore } from '#lib/selection/cross-block/range-paste.js';
import { splitsLineEndingPair } from '#lib/core/line-ending-pairs.js';
import { splitsSurrogatePair } from '#lib/core/lines.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	pressKeyAt,
	surfaceAt
} from '#lib/test/harness/mount-editor.svelte.js';
import { pressKey } from '#lib/test/harness/settle.js';
import { WRITE_ROUTES } from '#lib/test/harness/write-routes.js';
import { makeEditorActionsDeps } from '#lib/test/harness/editor-actions.js';
import { makeSearchReplace, scanCompiled } from '#lib/test/harness/search-replace.js';
import { makeReorderHarness } from '../../editor-actions/reorder-harness';
import { rangeContext } from '../../selection/cross-block/range-context';
import { boxOf, reorderingBoxes } from '../fixtures/reordering-boxes';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

interface Heard {
	before: string;
	changes: readonly Change[];
}

const splits = (text: string, at: number) =>
	splitsLineEndingPair(text, at) || splitsSurrogatePair(text, at);

/** Why `changes` aren't `after`'s smallest changes to `before`, or null. */
function broken({ before, changes }: Heard, after: string, trims = true): string | null {
	if (changedBytes(before, 0, before.length, changes) !== after) return 'gives other bytes';
	let grown = 0;
	for (const c of changes) {
		const at = c.from + grown;
		if (splits(before, c.from) || splits(before, c.to)) return `splits a pair at ${c.from}`;
		if (splits(after, at) || splits(after, at + c.insert.length)) return `splits at ${at}`;
		const [own] = trimmedChange(before, c, null);
		if (trims && JSON.stringify(own) !== JSON.stringify(c)) return `not its own trim at ${c.from}`;
		grown += c.insert.length - (c.to - c.from);
	}
	return null;
}

/** Bytes a change rewrites unchanged: the longest common subsequence of its old and new text. */
function keptBytes(before: string, { from, to, insert }: ByteChange): number {
	const old = before.slice(from, to);
	let row = new Array<number>(insert.length + 1).fill(0);
	for (const ch of old) {
		const next = [0];
		for (let j = 0; j < insert.length; j++)
			next.push(ch === insert[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]));
		row = next;
	}
	return row[insert.length];
}

/** Every change of `own` reported, each change its own trim, and none rewriting a byte it keeps. */
function expectExact(heard: Heard, after: string, own: readonly ByteChange[]): void {
	const covered = (c: ByteChange) =>
		heard.changes.some((h) => h.from <= c.from && c.to <= h.to && h.insert.includes(c.insert));
	expect(own.filter((c) => !covered(c))).toEqual([]);
	expect(broken(heard, after)).toBeNull();
	expect(heard.changes.map((c) => keptBytes(heard.before, c))).toEqual(heard.changes.map(() => 0));
}

/** `source` mounted with a listener; `during` gives the edits it hears in `write`, each with the
 *  text before it. */
async function listened(source: string, plugins: readonly unknown[] = []) {
	let heard: Heard[] = [];
	let text = '';
	const listener = definePluginUnit({
		name: 'listener',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			setup(editor) {
				editor.on('edit', (info) => {
					heard.push({ before: text, changes: info.changes });
					text = info.doc.text;
				});
			}
		})
	});
	const m = await mountSettled<EditorTestSurface>({
		source,
		plugins: [listener, ...(plugins as [])]
	});
	const during = async (write: () => Promise<unknown>) => {
		[heard, text] = [[], m.source()];
		await write();
		await m.settle();
		return heard;
	};
	return { m, during };
}

/** What a headless editor's writes during `write` changed, read as one `edit` reads them. */
async function heardHeadless(deps: EditorActionsDeps, write: () => Promise<unknown>) {
	const changes = createEditChanges();
	changes.listen();
	const stop = deps.starts.follow({
		heard: (w) => changes.heard(w, deps.doc),
		readsBefore: () => true,
		readsChanges: () => true
	});
	const before = serialize(deps.doc);
	await write();
	stop();
	return { before, changes: changes.take(() => serialize(deps.doc))() };
}

describe('G1.347 every write route cuts its changes to the bytes that differ', () => {
	it.each(WRITE_ROUTES)('$name', async (route) => {
		const { m, during } = await listened(route.source(12), (route.plugins ?? []) as []);
		await route.setUp?.(m, 12);
		const heard = await during(() => route.write(m, 12));
		for (const [i, one] of heard.entries())
			expect(broken(one, heard[i + 1]?.before ?? m.source())).toBeNull();
	});
});

describe('G1.347 the gestures a peer meets most', () => {
	it('reports no change over the item text an ordered Enter renumbers past, nor its undo', async () => {
		const { m, during } = await listened('1. a\n2. b\n3. c\n');
		const [enter, undo] = await during(async () => {
			await pressKeyAt(m, [0, 0, 0], 1, { key: 'Enter' });
			m.instance.run('history.undo');
		});
		const coversB = ({ before, changes }: Heard) =>
			changes.some((c) => c.from <= before.indexOf('b') && before.indexOf('b') < c.to);
		expect([coversB(enter), coversB(undo)]).toEqual([false, false]);
		expect(broken(enter, undo.before)).toBeNull();
		expect(broken(undo, m.source())).toBeNull();
	});

	it('reports a key typed at 0 of `ab` where it was typed', async () => {
		const { m, during } = await listened('ab\n');
		const [typed] = await during(async () => {
			const el = surfaceAt(m, [0]);
			el.textContent = 'aab';
			placeCaret(el, 1);
			el.dispatchEvent(new InputEvent('input', { bubbles: true }));
		});
		expect(typed.changes).toEqual([{ from: 0, to: 0, insert: 'a' }]);
	});

	it("reports a format chord's two markers", async () => {
		const { m, during } = await listened('a word b\n');
		const [chord] = await during(async () => {
			await m.instance.__test.setPathSelection({
				anchor: { path: [0], offset: 2 },
				focus: { path: [0], offset: 6 }
			});
			m.instance.run('format.toggleStrong');
		});
		expect(chord.changes).toEqual([
			{ from: 2, to: 2, insert: '**' },
			{ from: 6, to: 6, insert: '**' }
		]);
	});

	it('reports each item Tab moves over a selected run by its own lines', async () => {
		const { m, during } = await listened('- a\n- b\n- c\n');
		const heard = await during(async () => {
			await m.instance.__test.setPathSelection({
				anchor: { path: [0, 1, 0], offset: 0 },
				focus: { path: [0, 2, 0], offset: 1 }
			});
			await pressKey(surfaceAt(m, [0, 1, 0]), { key: 'Tab' });
		});
		expect(heard.length).toBeGreaterThan(0);
		for (const [i, one] of heard.entries())
			expect(broken(one, heard[i + 1]?.before ?? m.source())).toBeNull();
	});

	it("reports a draft's own insert", async () => {
		const { m, during } = await listened('ab\n');
		const own = [{ from: 0, to: 0, insert: 'a' }];
		const [draft] = await during(() => m.instance.edit().replace({ from: 0, to: 0 }, 'a').commit());
		expect(draft.changes).toEqual(own);
	});

	it('reports an item moved by its chord out and back in, the item it passed untouched', async () => {
		const { m, during } = await listened('- a\n- b\n- c\n');
		const [moved] = await during(() =>
			pressKeyAt(m, [0, 0, 0], 1, { key: 'ArrowDown', altKey: true })
		);
		expect(m.source()).toBe('- b\n- a\n- c\n');
		expectExact(moved, m.source(), [
			{ from: 0, to: 4, insert: '' },
			{ from: 8, to: 8, insert: '- a\n' }
		]);
	});

	// Miss-analysis: the move rows moved a unit inside one list, and a trade across a loose list's
	// runs commits both runs, a route of its own.
	it("reports an item traded across a loose list's runs out and back in", async () => {
		const { m, during } = await listened('- alpha\n\n- beta\n\n- gamma\n');
		const [moved] = await during(() =>
			pressKeyAt(m, [1, 0, 0], 1, { key: 'ArrowDown', altKey: true })
		);
		expect(m.source()).toBe('- alpha\n\n- gamma\n\n- beta\n');
		expectExact(moved, m.source(), [
			{ from: 9, to: 17, insert: '' },
			{ from: 25, to: 25, insert: '\n- beta\n' }
		]);
	});

	// Miss-analysis: every move row moved a bullet item, so no row met a renumbered digit touching
	// the moved item, which the read side merged into one change it never trimmed.
	it('reports an ordered item moved by its chord as changes each cut to its own trim', async () => {
		const { m, during } = await listened('1. a\n2. b\n3. c\n');
		const [moved] = await during(() =>
			pressKeyAt(m, [0, 0, 0], 1, { key: 'ArrowDown', altKey: true })
		);
		expect(m.source()).toBe('1. b\n2. a\n3. c\n');
		expect(broken(moved, m.source())).toBeNull();
		expect(moved.changes).toEqual([
			{ from: 1, to: 6, insert: '' },
			{ from: 10, to: 10, insert: '2. a\n' }
		]);
	});

	it("reports a `:::` box's body child moved by its chord out and back in", async () => {
		const box = (body: string[]) => boxOf(':::slides T', ':::', body);
		const { m, during } = await listened(`${box(['one', 'two', 'three'])}\n`, [reorderingBoxes]);
		const [moved] = await during(() => pressKeyAt(m, [0, 2], 0, { key: 'ArrowUp', altKey: true }));
		expect(m.source()).toBe(`${box(['two', 'one', 'three'])}\n`);
		expectExact(moved, m.source(), [
			{ from: 13, to: 13, insert: 'two\n\n' },
			{ from: 17, to: 22, insert: '' }
		]);
	});

	it('reports a block dragged past three blocks out and back in', async () => {
		const h = makeReorderHarness('a\n\nb\n\nc\n\nd\n\ne\n');
		const heard = await heardHeadless(h.deps, () => h.reorder.moveReorderUnit([0], 3));
		expect(serialize(h.deps.doc)).toBe('b\n\nc\n\nd\n\na\n\ne\n');
		expectExact(heard, serialize(h.deps.doc), [
			{ from: 0, to: 3, insert: '' },
			{ from: 11, to: 11, insert: '\na\n' }
		]);
	});

	it('reports Replace All by each hit, two to a line, across two blocks', async () => {
		const { deps, sr } = makeSearchReplace('one zz and zz two\n\nzz x zz\n');
		const heard = await heardHeadless(deps, () => sr.replaceAll(scanCompiled(deps.doc, 'zz'), 'Y'));
		expect(heard.changes).toEqual([
			{ from: 4, to: 6, insert: 'Y' },
			{ from: 11, to: 13, insert: 'Y' },
			{ from: 19, to: 21, insert: 'Y' },
			{ from: 24, to: 26, insert: 'Y' }
		]);
	});

	it('reports a word dragged within its line out and back in', async () => {
		const harness = makeEditorActionsDeps('one two three four\n');
		const ctx = rangeContext(harness.deps, createUndoController(harness.deps));
		const heard = await heardHeadless(harness.deps, () =>
			dropThroughCore(
				ctx,
				heldSpan(ctx, { path: [0], start: 4, end: 8 })!,
				{ path: [0], offset: 14 },
				false
			)
		);
		expect(serialize(harness.deps.doc)).toBe('one three two four\n');
		expectExact(heard, serialize(harness.deps.doc), [
			{ from: 4, to: 8, insert: '' },
			{ from: 14, to: 14, insert: 'two ' }
		]);
	});
});
