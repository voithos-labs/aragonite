// @vitest-environment jsdom
// What the selected-widget keydown handler may consume: "consumed" for a key it leaves cancellable
// lets the browser edit behind the CST, and reading only `e.key` in the destructive branch lets
// word-delete take the whole widget. The keymap runs after this handler, so "consumed" stays
// narrow.
import { describe, it, expect, beforeAll } from 'vitest';
import { augmentInlineWidgetKind } from '#lib/core/inline/inline-widgets.js';
import { imageWidgetOnSelectedKey } from '#lib/components/image/image-widget-editing.js';
import type { WidgetInteractionDeps } from '#lib/components/blocks/text/widget-interaction.js';
import { harness } from './widget-selected-fixture';

beforeAll(() => {
	augmentInlineWidgetKind('image', { onSelectedKey: imageWidgetOnSelectedKey });
});

function key(name: string, modifiers: Partial<KeyboardEvent> = {}): KeyboardEvent {
	return new KeyboardEvent('keydown', { key: name, cancelable: true, ...modifiers });
}

const SOURCE = 'hello ![a](u) world\n';
const WIDGET_START = 6;

describe('an unclaimed key is swallowed with its default cancelled', () => {
	// Every key the branches above do not take. Each one's browser default edits the
	// contenteditable or moves focus out of it while the widget stays selected.
	it.each(['Tab', 'Insert'])('%s reports consumed and is preventDefault-ed', async (name) => {
		const b = harness(SOURCE, WIDGET_START);
		const e = key(name);

		expect(await b.interaction.handleSelectedWidgetKeydown(e)).toBe(true);
		expect(e.defaultPrevented).toBe(true);
		expect(b.commits).toEqual([]);
	});
});

// Miss-analysis: Enter was pinned here as a key to swallow, so no row asked for the line it opens.
describe('Enter goes to the keymap with the caret past the widget', () => {
	it.each([{}, { shiftKey: true }])('with %o', async (modifiers) => {
		const carets: number[] = [];
		const b = harness(SOURCE, WIDGET_START, undefined, {
			cursor: {
				setRaw: (at: number) => carets.push(at)
			} as unknown as WidgetInteractionDeps['cursor']
		});
		const e = key('Enter', modifiers);

		expect(await b.interaction.handleSelectedWidgetKeydown(e)).toBe(false);
		expect(e.defaultPrevented).toBe(false);
		expect(carets).toEqual([SOURCE.indexOf(' world')]);
		expect(b.selection.widget).toBeNull();
	});
});

describe('a platform chord is not a widget gesture', () => {
	const chords: Partial<KeyboardEvent>[] = [{ ctrlKey: true }, { metaKey: true }];

	// Declining is what lets the chord reach the keymap dispatch further down the
	// chain; consuming it would leave undo dead for as long as a widget is selected.
	it.each(chords)('Z with %o declines so the keymap can bind it', async (mods) => {
		const b = harness(SOURCE, WIDGET_START);
		const e = key('z', mods);

		expect(await b.interaction.handleSelectedWidgetKeydown(e)).toBe(false);
		expect(e.defaultPrevented).toBe(false);
		expect(b.commits).toEqual([]);
	});

	it.each(chords)('Backspace with %o deletes nothing', async (mods) => {
		const b = harness(SOURCE, WIDGET_START);
		const e = key('Backspace', mods);

		expect(await b.interaction.handleSelectedWidgetKeydown(e)).toBe(false);
		expect(b.commits).toEqual([]);
	});

	// Arrows are the deliberate exception: selecting the widget cleared the browser range, so a
	// handler reading the caret would see offset 0 and move focus to a block that is not there.
	it.each(['ArrowLeft', 'ArrowRight'])('%s with a chord stays swallowed', async (name) => {
		const b = harness(SOURCE, WIDGET_START);
		const e = key(name, { ctrlKey: true });

		expect(await b.interaction.handleSelectedWidgetKeydown(e)).toBe(true);
		expect(e.defaultPrevented).toBe(true);
	});
});

// Without these cases, the chord checks could pass by disabling the destructive branches.
describe('the same keys without a chord still act', () => {
	it.each(['Backspace', 'Delete'])('%s deletes the selected widget', async (name) => {
		const b = harness(SOURCE, WIDGET_START);

		expect(await b.interaction.handleSelectedWidgetKeydown(key(name))).toBe(true);
		expect(b.commits).toHaveLength(1);
		expect(b.commits[0].raw).toBe('hello  world\n');
		expect(b.carets).toEqual([WIDGET_START]);
	});

	it('a printable key replaces the selected widget', async () => {
		const b = harness(SOURCE, WIDGET_START);

		expect(await b.interaction.handleSelectedWidgetKeydown(key('x'))).toBe(true);
		expect(b.commits).toHaveLength(1);
		expect(b.commits[0].raw).toBe('hello x world\n');
		// Miss-analysis: GH #441, the bytes were pinned but not the caret, so a second key went unseen.
		expect(b.carets).toEqual([WIDGET_START + 1]);
	});
});
