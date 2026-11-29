// @vitest-environment jsdom
// A plugin's `fencedBlock`: a code fence with its info string, or its own opening and closing lines,
// read by the editors that run the plugin; a written body line never closes it early, and a
// completion that wouldn't read back as it is refused.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { definePlugin } from '#lib/schema/plugin-install.js';
import { fencedBlock } from '#lib/components/block-makers/fenced-block.js';
import type { FencedBlockSpec } from '#lib/schema/block-shapes.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	pressKeyAt,
	surfaceAt,
	typeInto
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(() => installLayoutStubs());
afterEach(destroyMountedEditors);

function fenced(spec: Partial<FencedBlockSpec>) {
	return definePlugin({
		name: 'fences',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			blocks: [
				fencedBlock({
					name: 'demo',
					label: 'Demo',
					fence: { info: 'demo' },
					sample: '```demo\nx\n```',
					insert: { none: 'a test block type' },
					...spec
				} as FencedBlockSpec)
			]
		})
	});
}

const kindAt = (m: ReturnType<typeof mountEditor>, i: number) => m.instance.getBlockKindAt([i]);

describe('a fenced block on a code fence', () => {
	it('takes the fence with its info string, and leaves the others to the code block', async () => {
		const source = '```demo\nx\n```\n\n```js\ny\n```\n';
		const m = mountEditor({ source, plugins: [fenced({})] });
		const plain = mountEditor({ source, plugins: [] });
		await m.settle();
		expect([kindAt(m, 0), kindAt(m, 1)]).toEqual(['fences/demo', 'fencedCode']);
		expect(kindAt(plain, 0)).toBe('fencedCode');
	});

	it('grows its fence when a body line would close it', async () => {
		const m = mountEditor({ source: '```demo\nx\n```\n', plugins: [fenced({})] });
		await m.settle();
		typeInto(surfaceAt(m, [0]), '```demo\n```\nx\n```');
		await m.settle();
		expect(m.instance.__test.readSource()).toBe('````demo\n```\nx\n````\n');
		expect(kindAt(m, 0)).toBe('fences/demo');
	});
});

describe('a fenced block on its own lines', () => {
	const own = (escape?: (line: string) => string) =>
		fenced({
			fence: { open: /^%%begin$/, close: '%%end', ...(escape ? { escape } : {}) },
			sample: '%%begin\nx\n%%end',
			insert: { none: 'a test block type' }
		});

	it('is its opening line to its closing line', async () => {
		const m = mountEditor({ source: '%%begin\nx\n%%end\n', plugins: [own()] });
		await m.settle();
		expect(kindAt(m, 0)).toBe('fences/demo');
	});

	it('waits as plain text until its closer arrives', async () => {
		const m = mountEditor({ source: '%%begin\nx\n', plugins: [own()] });
		await m.settle();
		expect(kindAt(m, 0)).toBe('paragraph');
	});

	it.each([
		['a cut closing line', '%%begin\nx'],
		['a cut down to the opener', '%%begin'],
		['text typed onto the closing line', '%%begin\nx\n%%end y']
	])('gets its closer back after %s, once', async (_name, typed) => {
		const m = mountEditor({ source: '%%begin\nx\n%%end\n\nafter\n', plugins: [own()] });
		await m.settle();
		typeInto(surfaceAt(m, [0]), typed);
		await m.settle();
		expect(m.instance.__test.readSource()).toBe(`${typed}\n%%end\n\nafter\n`);
		expect([kindAt(m, 0), kindAt(m, 1)]).toEqual(['fences/demo', 'paragraph']);
	});

	// The write keeps no fence it can't read, so a broken opener leaves the bytes as typed.
	it('reads as plain text once a write breaks its opening line', async () => {
		const m = mountEditor({ source: '%%begin\nx\n%%end\n\nafter\n', plugins: [own()] });
		await m.settle();
		typeInto(surfaceAt(m, [0]), '%%begi\nx\n%%end');
		await m.settle();
		expect(m.instance.__test.readSource()).toBe('%%begi\nx\n%%end\n\nafter\n');
		expect([kindAt(m, 0), kindAt(m, 1)]).toEqual(['paragraph', 'paragraph']);
	});

	it('escapes a body line that would close it early', async () => {
		const m = mountEditor({ source: '%%begin\nx\n%%end\n', plugins: [own((line) => ` ${line}`)] });
		await m.settle();
		typeInto(surfaceAt(m, [0]), '%%begin\n%%end\nx\n%%end');
		await m.settle();
		expect(m.instance.__test.readSource()).toBe('%%begin\n %%end\nx\n%%end\n');
		expect(kindAt(m, 0)).toBe('fences/demo');
	});
});

describe('a completion', () => {
	const completing = (lines: string[]) =>
		fenced({
			fence: { open: /^\$\$$/, close: '$$' },
			sample: '$$\nx\n$$',
			insert: { none: 'a test block type' },
			complete: {
				on: 'enter',
				line: /^\$\$$/,
				complete: () => ({ lines, caret: { line: 1, col: 0 } })
			}
		});

	it('writes the full block when Enter is pressed on its line', async () => {
		const m = mountEditor({ source: '$$\n', plugins: [completing(['$$', '', '$$'])] });
		await m.settle();
		await pressKeyAt(m, [0], 2, { key: 'Enter' });
		await m.settle();
		expect(m.instance.__test.readSource()).toBe('$$\n\n$$\n');
		expect(kindAt(m, 0)).toBe('fences/demo');
	});

	// Miss-analysis: no test parsed a fence or pressed Enter with the owning plugin left out (GH #266).
	it('is not asked in an editor that leaves its plugin out', async () => {
		const plugin = completing(['$$', '', '$$']);
		const listing = mountEditor({ source: '$$\n', plugins: [plugin] });
		const leaving = mountEditor({ source: '$$\n', plugins: [] });
		for (const m of [listing, leaving]) {
			await m.settle();
			await pressKeyAt(m, [0], 2, { key: 'Enter' });
			await m.settle();
		}
		expect(listing.instance.__test.readSource()).toBe('$$\n\n$$\n');
		expect(leaving.instance.__test.readSource()).not.toContain('$$\n\n$$');
	});

	// `registerBlockCompleter` took a function of the line; a pattern taking any line is that.
	it('reads the whole line through a pattern taking any line, and declines with null', async () => {
		const byLine = fenced({
			fence: { open: /^\$\$$/, close: '$$' },
			sample: '$$\nx\n$$',
			insert: { none: 'a test block type' },
			complete: {
				on: 'enter',
				line: /^.*$/,
				complete: ([line]) =>
					line === '$$' ? { lines: ['$$', '', '$$'], caret: { line: 1, col: 0 } } : null
			}
		});
		const taken = mountEditor({ source: '$$\n', plugins: [byLine] });
		const declined = mountEditor({ source: 'ab\n', plugins: [byLine] });
		const plain = mountEditor({ source: 'ab\n' });
		for (const m of [taken, declined, plain]) {
			await m.settle();
			await pressKeyAt(m, [0], 2, { key: 'Enter' });
			await m.settle();
		}
		expect(taken.instance.__test.readSource()).toBe('$$\n\n$$\n');
		expect(declined.instance.__test.readSource()).toBe(plain.instance.__test.readSource());
	});

	it("is refused when what it writes wouldn't read back as the block", async () => {
		const m = mountEditor({ source: '$$\n', plugins: [completing(['$$', '', 'not a closer'])] });
		await m.settle();
		await pressKeyAt(m, [0], 2, { key: 'Enter' });
		await m.settle();
		expect(m.instance.__test.readSource()).not.toContain('not a closer');
	});
});
