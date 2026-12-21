// @vitest-environment jsdom
// The plugin's two hover delays, from its options to the card a resting pointer opens. No row held
// the options' way to the card: the delays were constants the hover module read by itself.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installPluginList } from '#lib/schema/plugin-unit.js';
import type { MarkAt, Paint } from '#lib/plugin.js';
import { spellcheck, type SpellcheckOptions } from '#packages/spellcheck/src/index.js';
import {
	destroyMountedEditors,
	installLayoutStubs
} from '#lib/test/harness/mount-editor.svelte.js';
import { readingEditor } from './reading-editor';

beforeAll(() => installLayoutStubs());
afterEach(() => {
	vi.useRealTimers();
	return destroyMountedEditors();
});

const DOC = 'say teh cat\n';
const anchor = { left: 40, top: 10, right: 70, bottom: 30 } as DOMRect;

/** The plugin set up over a mounted editor, with the wave over `teh` and the rows it opens. */
async function waveOver(options: Partial<SpellcheckOptions>) {
	const { editor } = await readingEditor(DOC);
	const plugin = spellcheck({
		dictionary: { check: (word) => word !== 'teh', suggest: () => ['the'] },
		...options
	});
	const [installed] = installPluginList([plugin], (error) => {
		throw error.cause;
	});
	const { setup, paint } = installed.contribution;
	const opened: unknown[] = [];
	let open = false;
	vi.spyOn(editor, 'openRows').mockImplementation((_action, range) => {
		opened.push(range);
		open = true;
		return {
			get isOpen() {
				return open;
			},
			close: () => void (open = false),
			takeKeys: () => {}
		};
	});
	const dispose = setup!(editor);
	const marks = paint!(editor.blockAt(4)!, undefined as never) as Paint[];
	const wave = marks.find((mark) => mark.type === 'mark' && mark.from === 4);
	if (!wave || wave.type !== 'mark' || !wave.hover) throw new Error('no wave over `teh`');
	const at: MarkAt = { range: { from: 4, to: 7 }, anchor, rects: [] };
	return { hover: wave.hover, at, opened, isOpen: () => open, dispose };
}

describe('the spell check hover delays', () => {
	it('opens the card after the rest the plugin was given, and closes it after its grace', async () => {
		const wave = await waveOver({ hoverOpenDelay: 100, hoverCloseDelay: 50 });
		vi.useFakeTimers();
		wave.hover(wave.at);
		vi.advanceTimersByTime(99);
		expect(wave.opened).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(wave.opened).toHaveLength(1);
		wave.hover(null);
		vi.advanceTimersByTime(49);
		expect(wave.isOpen()).toBe(true);
		vi.advanceTimersByTime(1);
		expect(wave.isOpen()).toBe(false);
	});

	it('rests 400 ms when the plugin is given no delay', async () => {
		const wave = await waveOver({});
		vi.useFakeTimers();
		wave.hover(wave.at);
		vi.advanceTimersByTime(399);
		expect(wave.opened).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(wave.opened).toHaveLength(1);
	});
});
