// @vitest-environment jsdom
// Miss-analysis: the dev check on a key passed on re-read the block's path after an await, and only
// a cut sent in the keydown's own breath reached it, which the unit gestures happened to send.
// The selected-widget keydown reads the selection before its first await: the key's own write (a
// cut, say) can unmount the block, and a read of its path after that answers nothing.
import { describe, expect, it } from 'vitest';
import { selectWidgetWhole } from '#lib/selection/place-caret.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { harness } from './widget-selected-fixture';

const SOURCE = 'hello ![a](u) world\n';
const WIDGET_START = 6;

/** A selection with the widget selected or not, counting each read of the widget it holds. */
function countedSelection(selected: boolean) {
	const selection = createSelectionState();
	if (selected) {
		const target = { paragraphPath: [0], sourceStart: WIDGET_START, preSelectOffset: WIDGET_START };
		selectWidgetWhole(selection, testCaretWriter, target, () => null);
	}
	let reads = 0;
	const counted = new Proxy(selection, {
		get(target, key) {
			if (key === 'widgetIn') reads++;
			const value = Reflect.get(target, key);
			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
	return { counted, reads: () => reads };
}

const KEYS: [string, KeyboardEventInit, boolean][] = [
	['Ctrl+X with no widget selected', { key: 'x', ctrlKey: true }, false],
	['Ctrl+X passed on by a selected widget', { key: 'x', ctrlKey: true }, true],
	['ArrowUp leaving a selected widget', { key: 'ArrowUp' }, true]
];

describe('a selected-widget keydown reads the selection before its first await', () => {
	it.each(KEYS)('%s', async (_, init, selected) => {
		const { counted, reads } = countedSelection(selected);
		const { interaction } = harness(SOURCE, WIDGET_START, undefined, {
			selection: counted,
			cursor: { setRaw: () => {} } as never
		});
		const handled = interaction.handleSelectedWidgetKeydown(
			new KeyboardEvent('keydown', { cancelable: true, ...init })
		);
		const readBeforeAwait = reads();
		expect(await handled).toBe(false);
		expect(readBeforeAwait).toBeGreaterThan(0);
		expect(reads()).toBe(readBeforeAwait);
	});
});
