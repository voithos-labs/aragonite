// @vitest-environment jsdom
// A draft, the one write a plugin or a host makes: its byte ranges land as one undo step, past what
// the author typed meanwhile, or it's refused with the reason when a write touched one of them.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Document } from '#lib/core/nodes.js';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import { definePluginUnit, type Editor } from '#lib/schema/plugin-unit.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled,
	placeCaret,
	surfaceAt,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { SYNTAX_PLUGINS } from '../../behavior/corpus';

type Surface = { getDocument(): Document; getUndoStack(): { undo: unknown[] } };

beforeAll(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	expect(takeDevWarns()).toEqual([]);
});

async function mounted(source: string, presentationMode: PresentationMode = 'source') {
	return mountSettled<Surface>({ source, presentationMode });
}

/** A keystroke as the browser leaves it: the block's new text, the caret after what was typed. */
async function typeAt(editor: MountedEditor<Surface>, path: number[], text: string, caret: number) {
	const el = surfaceAt(editor, path);
	el.textContent = text;
	placeCaret(el, caret);
	el.dispatchEvent(new InputEvent('input', { bubbles: true }));
	await editor.settle();
}

async function undo(editor: MountedEditor<Surface>) {
	editor.instance.run('history.undo');
	await editor.settle();
	return editor.source();
}

const CARD = '[card]';

describe('a draft', () => {
	it('writes two far-apart ranges as one undo step, the block between left alone', async () => {
		let context: Editor | null = null;
		const writer = definePluginUnit({
			name: 'unit-draft-writer',
			version: '1.0.0',
			editor: '*',
			contributes: () => ({ setup: (given) => void (context = given) })
		});
		const editor = await mountSettled<Surface>({
			source: 'one\n\ntwo\n\nthree\n',
			plugins: [writer]
		});
		const between = editor.instance.__test.getDocument().children[1];

		const draft = context!.edit().replace({ from: 0, to: 3 }, 'ONE');
		const result = await draft.replace({ from: 10, to: 15 }, 'THREE').commit();
		await editor.settle();

		expect(result).toEqual({ ok: true });
		expect(editor.source()).toBe('ONE\n\ntwo\n\nTHREE\n');
		expect(editor.instance.__test.getDocument().children[1]).toBe(between);
		expect(editor.instance.__test.getUndoStack().undo).toHaveLength(1);
		expect(await undo(editor)).toBe('one\n\ntwo\n\nthree\n');
	});

	// Miss-analysis: the one plugin row wrote through an old `setup` plugin, at one nesting level, and
	// the published checks drive no operation over two levels, so a plugin value's one step was unheld.
	it("writes a plugin value's draft inside a quote and below it as one undo step", async () => {
		let editor: Editor | null = null;
		const writer = definePluginUnit({
			name: 'unit-value-writer',
			version: '1.0.0',
			editor: '*',
			contributes: () => ({ setup: (given) => void (editor = given) })
		});
		const mounted = await mountSettled<Surface>({ source: '> one\n\ntwo\n', plugins: [writer] });

		const draft = editor!.edit().replace({ from: 2, to: 5 }, 'ONE');
		const result = await draft.replace({ from: 7, to: 10 }, 'TWO').commit();
		await mounted.settle();

		expect(result).toEqual({ ok: true });
		expect(mounted.source()).toBe('> ONE\n\nTWO\n');
		expect(mounted.instance.__test.getUndoStack().undo).toHaveLength(1);
		expect(await undo(mounted)).toBe('> one\n\ntwo\n');
	});

	it('lands past typing elsewhere in its paragraph, before its range and after it', async () => {
		const editor = await mounted('Say @que here\n');
		const draft = editor.instance.edit();
		await typeAt(editor, [0], 'XSay @que here', 1);
		await typeAt(editor, [0], 'XSay @que hereY', 15);

		const result = await draft.replace({ from: 4, to: 8 }, CARD).commit();

		expect(result).toEqual({ ok: true });
		expect(editor.source()).toBe(`XSay ${CARD} hereY\n`);
	});

	it('goes stale while it waits once typing lands inside its range, and is refused', async () => {
		const editor = await mounted('Say @que here\n');
		const draft = editor.instance.edit().replace({ from: 4, to: 8 }, CARD);
		await typeAt(editor, [0], 'Say @quX here', 7);

		expect(draft.stale).toBe(true);
		expect(await draft.commit()).toMatchObject({ ok: false, reason: 'moved' });
		expect(editor.source()).toBe('Say @quX here\n');
	});

	// Miss-analysis: every waiting-draft row typed a letter unlike its neighbours, where a diff can't
	// tell typing inside a range's last letters from typing just past them.
	describe('with a letter typed beside the same letter', () => {
		const LEAF = 'Say @que here';
		// The draft holds `@que`, the leaf's bytes 4 to 8; a letter typed at 4 or at 8 is outside it.
		const twins = [3, 4, 5, 7, 8, 9].flatMap((at) =>
			[...new Set([LEAF[at - 1], LEAF[at]])].map((letter) => ({ at, letter }))
		);
		const cases = ['top-level', 'quoted'].flatMap((where) => twins.map((t) => ({ where, ...t })));

		it.each(cases)('in a $where paragraph, $letter at $at lands as typed or refuses', async (c) => {
			const marker = c.where === 'quoted' ? '> ' : '';
			const editor = await mounted(`${marker}${LEAF}\n`);
			const draft = editor.instance
				.edit()
				.replace({ from: marker.length + 4, to: marker.length + 8 }, CARD);
			const typed = LEAF.slice(0, c.at) + c.letter + LEAF.slice(c.at);
			await typeAt(editor, marker ? [0, 0] : [0], typed, c.at + 1);

			const result = await draft.commit();
			const inside = c.at > 4 && c.at < 8;
			const before = c.at <= 4 ? 5 : 4;
			if (result.ok) {
				expect(editor.source()).toBe(
					`${marker}${typed.slice(0, before)}${CARD}${typed.slice(before + 4)}\n`
				);
			} else expect(result).toMatchObject({ reason: 'moved' });
			// A top-level keystroke says where it typed; in a container only typing inside must refuse.
			if (inside || !marker) expect(result.ok).toBe(!inside);
		});
	});

	// Miss-analysis: a draft mapped its range through one run over the whole write, so a chord's
	// markers at the range's edges read as a write inside it.
	it('lands inside a format chord wrapped around its range', async () => {
		const editor = await mountSettled<EditorTestSurface>({ source: 'Say @que here\n' });
		const draft = editor.instance.edit().replace({ from: 4, to: 8 }, CARD);
		await editor.instance.__test.setPathSelection({
			anchor: { path: [0], offset: 4 },
			focus: { path: [0], offset: 8 }
		});
		editor.instance.run('format.toggleStrong');
		await editor.settle();

		expect(editor.source()).toBe('Say **@que** here\n');
		expect(await draft.commit()).toEqual({ ok: true });
		expect(editor.source()).toBe(`Say **${CARD}** here\n`);
	});

	it('lands past a letter typed after its range in a quote', async () => {
		const editor = await mounted('> Say @que here\n');
		const draft = editor.instance.edit().replace({ from: 6, to: 10 }, CARD);
		await typeAt(editor, [0, 0], 'Say @quex here', 9);
		expect(await draft.commit()).toEqual({ ok: true });
		expect(editor.source()).toBe(`> Say ${CARD}x here\n`);
	});

	it('gives a query, typing elsewhere, and the card that lands last three undo steps', async () => {
		const editor = await mounted('Say\n\nNotes\n');
		await typeAt(editor, [0], 'Say @que', 8);
		const pick = editor.instance.edit();
		await typeAt(editor, [1], 'Notes ab', 8);

		expect(await pick.replace({ from: 4, to: 8 }, CARD).commit()).toEqual({ ok: true });
		await editor.settle();

		expect(editor.source()).toBe(`Say ${CARD}\n\nNotes ab\n`);
		expect(await undo(editor)).toBe('Say @que\n\nNotes ab\n');
		expect(await undo(editor)).toBe('Say @que\n\nNotes\n');
		expect(await undo(editor)).toBe('Say\n\nNotes\n');
	});

	it('leaves the author caret where it was when it writes elsewhere', async () => {
		const editor = await mounted('one\n\ntwo\n');
		placeCaret(surfaceAt(editor, [1]), 2);
		const before = editor.instance.__test.getPathSelection();

		expect(await editor.instance.edit().replace({ from: 0, to: 3 }, 'ONE!').commit()).toEqual({
			ok: true
		});
		await editor.settle();

		expect(editor.instance.__test.getPathSelection()).toEqual(before);
	});
});

// Miss-analysis: every draft row wrote prose, so none met the closer every other write gives an opener.
describe('a draft writing an opener above a block of its family', () => {
	// A caret named in the draft's own bytes moves past the closer the editor added above it.
	it.each([
		['at the top level', 'xy\n\n$$\nx\n$$\n\nend\n', '$$\n$$\n\n$$\nx\n$$\n\nEND\n', [2]],
		[
			'inside a quote',
			'> xy\n>\n> $$\n> x\n> $$\n\nend\n',
			'> $$\n> $$\n>\n> $$\n> x\n> $$\n\nEND\n',
			[1]
		]
	])('closes it %s, as one undo step', async (_, source, after, endPath) => {
		const editor = await mountSettled<Surface>({ source, plugins: SYNTAX_PLUGINS });
		const at = source.indexOf('xy');
		const end = source.indexOf('end');

		const draft = editor.instance
			.edit()
			.replace({ from: at, to: at + 2 }, '$$')
			.replace({ from: end, to: end + 3 }, 'END');
		expect(await draft.commit({ caret: end + 3 })).toEqual({ ok: true });
		await editor.settle();

		expect(editor.source()).toBe(after);
		const caret = { path: endPath, offset: 3 };
		expect(editor.instance.__test.getPathSelection()).toEqual({ anchor: caret, focus: caret });
		expect(await undo(editor)).toBe(source);
	});

	// The author's caret inside the write, or a caret named on the opener, stays in front of the closer.
	describe.each(['source', 'live'] as const)('in %s mode', (presentationMode) => {
		const rows: [string, string, string, number[], boolean][] = [
			['at the top level', 'xy\n\n$$\nx\n$$\n', '$$\n$$\n\n$$\nx\n$$\n', [0], false],
			[
				'inside a quote',
				'> xy\n>\n> $$\n> x\n> $$\n',
				'> $$\n> $$\n>\n> $$\n> x\n> $$\n',
				[0, 0],
				false
			]
		];
		it.each(rows.flatMap((row) => [row, [`${row[0]}, named`, ...row.slice(1)] as typeof row]))(
			'keeps the caret on the opener %s',
			async (name, source, after, path) => {
				const editor = await mountSettled<Surface>({
					source,
					plugins: SYNTAX_PLUGINS,
					presentationMode
				});
				placeCaret(surfaceAt(editor, path), 1);
				const at = source.indexOf('xy');

				const draft = editor.instance.edit().replace({ from: at, to: at + 2 }, '$$');
				const caret = name.endsWith('named') ? { caret: at + 2 } : undefined;
				expect(await draft.commit(caret)).toEqual({ ok: true });
				await editor.settle();

				expect(editor.source()).toBe(after);
				const { focus } = editor.instance.__test.getPathSelection()!;
				expect(focus.path).toEqual(path);
				// The landing moves a caret off the `$$` line into the empty body, still above the closer.
				expect(focus.offset).toBeLessThanOrEqual('$$\n'.length);
			}
		);
	});
});

// Miss-analysis: every draft row that moved a break's line carried one change, so a backslash left
// between two changes of one draft read as the draft's own and stayed.
describe('a draft moving a hard break’s line out of its block', () => {
	const SOURCE = 'ab\\\ncd\n';
	describe.each(['source', 'live'] as const)('in %s mode', (presentationMode) => {
		it.each([
			[
				'beside a change before it',
				[
					[0, 0, 'X'],
					[4, 4, '# y\n']
				],
				'Xab\n# y\ncd\n'
			],
			['alone', [[4, 4, '# y\n']], 'ab\n# y\ncd\n'],
			['with the backslash its own', [[0, 4, 'Xab\\\n# y\n']], 'Xab\\\n# y\ncd\n']
		] as const)('%s', async (_, replaces, after) => {
			const editor = await mountSettled<Surface>({ source: SOURCE, presentationMode });
			const draft = editor.instance.edit();
			for (const [from, to, text] of replaces) draft.replace({ from, to }, text);
			expect(await draft.commit()).toEqual({ ok: true });
			await editor.settle();

			expect(editor.source()).toBe(after);
			expect(await undo(editor)).toBe(SOURCE);
		});
	});
});

describe('a draft refused', () => {
	const refusals: [
		string,
		string,
		(editor: MountedEditor<Surface>) => Promise<unknown>,
		string?
	][] = [
		[
			'unloaded',
			'one\n',
			async (editor) => {
				const draft = editor.instance.edit().replace({ from: 0, to: 3 }, 'ONE');
				editor.props.source = 'another\n';
				await editor.settle();
				return draft.commit();
			}
		],
		[
			'reading',
			'one\n',
			(editor) => editor.instance.edit().replace({ from: 0, to: 3 }, 'ONE').commit(),
			'reading'
		],
		[
			'overlap',
			'one two\n',
			(editor) =>
				editor.instance
					.edit()
					.replace({ from: 0, to: 5 }, 'x')
					.replace({ from: 4, to: 7 }, 'y')
					.commit()
		],
		[
			'illegal',
			'one\n',
			(editor) => editor.instance.edit().replace({ from: 0, to: 99 }, 'x').commit()
		],
		[
			'illegal',
			'one\r\ntwo\r\n',
			(editor) => editor.instance.edit().replace({ from: 4, to: 4 }, 'x').commit()
		],
		// Miss-analysis: the rows split only a `\r\n`, so none drew a character outside the BMP.
		[
			'illegal',
			'a\u{1F600}b\n',
			(editor) => editor.instance.edit().replace({ from: 2, to: 2 }, 'x').commit()
		],
		[
			'illegal',
			'a\u{1F600}b\n',
			(editor) => editor.instance.edit().replace({ from: 0, to: 2 }, 'x').commit()
		],
		['empty', 'one\n', (editor) => editor.instance.edit().commit()],
		[
			'empty',
			'one\n',
			(editor) => editor.instance.edit().replace({ from: 0, to: 3 }, 'one').commit()
		],
		[
			'empty',
			'one\n',
			(editor) => {
				const draft = editor.instance.edit().replace({ from: 0, to: 3 }, 'ONE');
				draft.end();
				return draft.commit();
			}
		]
	];

	it.each(refusals)('as %s, writing nothing, over %j', async (reason, source, run, mode) => {
		const editor = await mounted(source, (mode as PresentationMode) ?? 'source');
		const before = editor.source();
		expect(await run(editor)).toMatchObject({ ok: false, reason });
		await editor.settle();
		if (reason !== 'unloaded') expect(editor.source()).toBe(before);
	});

	it('not for a range on the edges of a surrogate pair', async () => {
		const editor = await mounted('a\u{1F600}b\n');
		const result = await editor.instance.edit().replace({ from: 1, to: 3 }, 'x').commit();
		expect(result).toEqual({ ok: true });
		expect(editor.source()).toBe('axb\n');
	});

	it('and an insert at a caret inside a surrogate pair lands before the pair', async () => {
		const editor = await mounted('a\u{1F600}b\n');
		await editor.instance.select(2);
		await editor.settle();
		const result = await editor.instance.edit().insert('x').commit();
		await editor.settle();
		expect([result, editor.source()]).toEqual([{ ok: true }, 'ax\u{1F600}b\n']);
	});
});

// Miss-analysis: `insertBelow` was the editor's own, so no row wrote a block of its own from a draft.
describe('a draft’s block of its own', () => {
	it('lands under the caret’s block, in the same undo step as its replacements', async () => {
		const editor = await mounted('alpha\n\nomega\n');
		placeCaret(surfaceAt(editor, [0]), 2);
		await editor.settle();

		const draft = editor.instance.edit().replace({ from: 7, to: 12 }, 'OMEGA');
		const result = await draft.insertBelow('# h\n').commit();
		await editor.settle();

		expect(result).toEqual({ ok: true });
		expect(editor.source()).toBe('alpha\n\n# h\n\nOMEGA\n');
		expect(await undo(editor)).toBe('alpha\n\nomega\n');
	});

	it('of nothing is a draft with nothing in it, as an insert of nothing is', async () => {
		const editor = await mounted('alpha\n');
		placeCaret(surfaceAt(editor, [0]), 2);
		await editor.settle();

		const result = await editor.instance.edit().insertBelow('').commit();

		expect(result).toMatchObject({ ok: false, reason: 'empty' });
		expect(editor.source()).toBe('alpha\n');
	});
});
