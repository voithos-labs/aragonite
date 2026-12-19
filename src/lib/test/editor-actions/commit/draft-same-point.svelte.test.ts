// @vitest-environment jsdom
// A draft's inserts at one byte land in the order they were called, an insert beside a replace
// from its byte lands in front of it, and `commit({ origin })` is heard on `edit`.
// Miss-analysis: a draft was only ever given ranges apart, so two at one byte read as an overlap.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditorTestSurface } from '#lib/components/editor-root/test-surface.js';
import type { EditorInstance } from '#lib/editor-props.js';
import type { EditInfo } from '#lib/editor-events.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';
import { SYNTAX_PLUGINS } from '../../behavior/corpus';

beforeAll(installLayoutStubs);
afterEach(async () => {
	await destroyMountedEditors();
	expect(takeDevWarns()).toEqual([]);
});

async function mounted(source: string) {
	const editor = await mountSettled<EditorTestSurface>({
		source,
		presentationMode: 'source',
		plugins: SYNTAX_PLUGINS
	});
	return { editor, handle: editor.instance as unknown as EditorInstance };
}

describe('a draft writing at one byte more than once', () => {
	it.each([
		[
			'two inserts',
			[
				[0, 0, 'A'],
				[0, 0, 'B']
			],
			'ABone\n'
		],
		[
			'three inserts',
			[
				[3, 3, '1'],
				[3, 3, '2'],
				[3, 3, '3']
			],
			'one123\n'
		],
		[
			'an insert, then a replace from its byte',
			[
				[0, 0, 'A'],
				[0, 3, 'X']
			],
			'AX\n'
		],
		[
			'a replace, then an insert at its start',
			[
				[0, 3, 'X'],
				[0, 0, 'A']
			],
			'AX\n'
		]
	] as const)('%s', async (_, writes, expected) => {
		const { editor, handle } = await mounted('one\n');
		let draft = handle.edit();
		for (const [from, to, text] of writes) draft = draft.replace({ from, to }, text);
		expect(await draft.commit()).toEqual({ ok: true });
		await editor.settle();
		expect(editor.source()).toBe(expected);
	});

	it('still refuses two replaces that overlap', async () => {
		const { handle } = await mounted('one\n');
		const draft = handle.edit().replace({ from: 0, to: 2 }, 'X').replace({ from: 1, to: 3 }, 'Y');
		expect((await draft.commit()).ok).toBe(false);
	});
});

describe("a draft's commit with an origin", () => {
	it('is heard on edit with that origin', async () => {
		const { editor, handle } = await mounted('one\n');
		const origin = { host: 'relay' };
		const heard: EditInfo[] = [];
		handle.on('edit', (e) => heard.push(e));
		await handle.edit().replace({ from: 0, to: 0 }, 'Z').commit({ origin });
		await editor.settle();
		expect(heard.map((e) => e.origin)).toEqual([origin]);
	});
});
