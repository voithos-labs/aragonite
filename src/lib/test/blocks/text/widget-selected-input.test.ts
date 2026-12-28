// @vitest-environment jsdom
// Miss-analysis: text over a selected widget was claimed after the block's own input steps, and only
// text, so the auto-pair took `*` first and no test sent a delete or a break with no key.
import { describe, it, expect } from 'vitest';
import { harness } from './widget-selected-fixture';
import type { WidgetInteractionDeps } from '#lib/components/blocks/text/widget-interaction.js';

const input = (inputType: string, init: InputEventInit = {}) =>
	new InputEvent('beforeinput', { inputType, cancelable: true, ...init });

describe('input that reaches a block whose widget is selected whole', () => {
	it.each(['Z', '*', '`'])('text %j replaces the widget, as its key does', (text) => {
		const { interaction, commits, selection } = harness('a ![x](u) b\n', 2);
		const e = input('insertText', { data: text });
		expect(interaction.inputOverSelected(e)).toBe(true);
		expect(e.defaultPrevented).toBe(true);
		expect(commits.map((c) => c.raw)).toEqual([`a ${text} b\n`]);
		expect(selection.widget).toBeNull();
	});

	it.each(['deleteContentBackward', 'deleteContentForward', 'deleteWordBackward'])(
		'%s removes the widget',
		(inputType) => {
			const { interaction, commits, selection } = harness('a ![x](u) b\n', 2);
			const e = input(inputType);
			expect(interaction.inputOverSelected(e)).toBe(true);
			expect(e.defaultPrevented).toBe(true);
			expect(commits.map((c) => c.raw)).toEqual(['a  b\n']);
			expect(selection.widget).toBeNull();
		}
	);

	it.each(['insertReplacementText', 'formatBold'])(
		'%s is refused and the widget stays selected',
		(inputType) => {
			const { interaction, commits, selection } = harness('a ![x](u) b\n', 2);
			const e = input(inputType, { data: 'word' });
			expect(interaction.inputOverSelected(e)).toBe(true);
			expect(e.defaultPrevented).toBe(true);
			expect(commits).toEqual([]);
			expect(selection.widget).not.toBeNull();
		}
	);

	it.each([
		['insertParagraph', 'Enter'],
		['insertLineBreak', 'Shift+Enter']
	])('%s puts the caret past the widget and runs %s there', (inputType, chord) => {
		const ran: unknown[] = [];
		const { interaction, commits, selection } = harness('a ![x](u) b\n', 2, undefined, {
			cursor: {
				setRaw: (at: number) => ran.push(at)
			} as unknown as WidgetInteractionDeps['cursor'],
			runChord: (ranChord) => void ran.push(ranChord)
		});
		const e = input(inputType);
		expect(interaction.inputOverSelected(e)).toBe(true);
		expect(e.defaultPrevented).toBe(true);
		expect(ran).toEqual([9, chord]);
		expect(commits).toEqual([]);
		expect(selection.widget).toBeNull();
	});

	it.each([
		['an IME’s run', input('insertCompositionText', { data: 'か' })],
		['a paste', input('insertFromPaste')],
		['undo', input('historyUndo')],
		['an input that can’t be cancelled', input('insertText', { data: 'Z', cancelable: false })]
	])('%s is left alone', (_name, e) => {
		const { interaction, commits, selection } = harness('a ![x](u) b\n', 2);
		expect(interaction.inputOverSelected(e)).toBe(false);
		expect(e.defaultPrevented).toBe(false);
		expect(commits).toEqual([]);
		expect(selection.widget).not.toBeNull();
	});

	it('takes nothing once the widget is no longer selected', () => {
		const { interaction, selection } = harness('a ![x](u) b\n', 2);
		selection.clearWidget();
		expect(interaction.inputOverSelected(input('insertText', { data: 'Z' }))).toBe(false);
	});
});

// Miss-analysis: every input here aimed at the widget, and none was a soft keyboard's edit aimed
// past it, which the widget took as its own delete.
describe('input a keyboard aims past a widget selected whole', () => {
	/** An input whose one target the block reads as `start`..`end`. */
	function aimedAt(inputType: string, start: number, end: number, init: InputEventInit = {}) {
		const e = input(inputType, init);
		Object.defineProperty(e, 'getTargetRanges', { value: () => [{} as StaticRange] });
		const cursor = {
			rawRangeOf: () => ({ start, end })
		} as unknown as WidgetInteractionDeps['cursor'];
		return { e, cursor };
	}

	it('ends the widget selection and is left to the block', () => {
		const { e, cursor } = aimedAt('deleteContentBackward', 9, 10);
		const { interaction, commits, selection } = harness('a ![x](u) b\n', 2, undefined, { cursor });
		expect(interaction.inputOverSelected(e)).toBe(false);
		expect(e.defaultPrevented).toBe(false);
		expect(commits).toEqual([]);
		expect(selection.widget).toBeNull();
	});

	it('removes it for a forward delete from the caret parked at its end', () => {
		const { e, cursor } = aimedAt('deleteContentForward', 9, 10);
		const { interaction, commits } = harness('a ![x](u) b\n', 2, undefined, { cursor });
		expect(interaction.inputOverSelected(e)).toBe(true);
		expect(commits.map((c) => c.raw)).toEqual(['a  b\n']);
	});

	it('takes text aimed at its edge as text over it', () => {
		const { e, cursor } = aimedAt('insertText', 9, 9, { data: 'Z' });
		const { interaction, commits } = harness('a ![x](u) b\n', 2, undefined, { cursor });
		expect(interaction.inputOverSelected(e)).toBe(true);
		expect(commits.map((c) => c.raw)).toEqual(['a Z b\n']);
	});
});
