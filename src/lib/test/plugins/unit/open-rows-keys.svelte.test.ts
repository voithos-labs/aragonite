// @vitest-environment jsdom
// Miss-analysis: every `openRows` row opened at a plain point and pressed no key, so the rows a
// resting pointer opened took Enter from the caret and wrote a suggestion over the word.
import { definePlugin } from '#lib/plugin.js';
import type { Block, MarkAt, Paint } from '#lib/plugin.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ActionRow, SelectionAction } from '#lib/schema/selection-action.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountSettled
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const RANGE = { from: 4, to: 7 };
const rect = new DOMRect(10, 20, 30, 16);
const atOf = (handler?: MarkAt['handler']): MarkAt => ({
	range: RANGE,
	anchor: rect,
	rects: [rect],
	...(handler && { handler })
});

/** Two rows that note their pick in `picked`. */
const rowsNoting = (picked: string[]): ActionRow[] =>
	['One', 'Two'].map((label) => ({ label, run: () => void picked.push(label) }));

/** An action offering `rowsNoting(picked)`, or what `rows` answers instead. */
function twoRows(picked: string[], rows?: () => Promise<readonly ActionRow[]>): SelectionAction {
	return { label: 'Word', rows: rows ?? (() => rowsNoting(picked)) };
}

async function mountWith(action: SelectionAction, paint?: (block: Block) => Paint[]) {
	const plugin = definePlugin({
		name: 'acts',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({ selectionActions: [action], ...(paint && { paint }) })
	});
	return mountSettled({ source: 'abc def ghi\n', plugins: [plugin] });
}

/** A text field drawn in the paragraph: a field of the editor's own that no card holds. */
const fieldInProse = (block: Block): Paint[] => [
	{
		type: 'widget',
		at: block.from,
		view: (target) => (target.append(document.createElement('input')), {})
	}
];

/** A keydown from the page, where the menu reads its keys; the event, to read what took it. */
function press(key: string): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
	document.body.dispatchEvent(event);
	return event;
}

const rowLabels = () =>
	[...document.querySelectorAll('.block-menu .md-menu-item')].map((el) => el.textContent?.trim());

const litRow = () =>
	[...document.querySelectorAll('.block-menu .md-menu-item')].findIndex((el) =>
		el.hasAttribute('data-active')
	);

describe('the keys of rows openRows opens', () => {
	it.each([
		{ under: "a hover's at", anchor: atOf('hover'), takes: false },
		{ under: "an activate's at", anchor: atOf('activate'), takes: true },
		{ under: "a click's at", anchor: atOf('click'), takes: true },
		{ under: 'an at naming no handler', anchor: atOf(), takes: true },
		{ under: 'a rect', anchor: rect, takes: true },
		{ under: 'a point', anchor: { x: 10, y: 20 }, takes: true }
	])('under $under, ArrowDown and Enter go to the rows: $takes', async ({ anchor, takes }) => {
		const picked: string[] = [];
		const action = twoRows(picked);
		const m = await mountWith(action);
		const open = m.instance.openRows(action, RANGE, anchor);
		await m.settle();

		const down = press('ArrowDown');
		await m.settle();
		expect([down.defaultPrevented, litRow()]).toEqual(takes ? [true, 1] : [false, 0]);
		const enter = press('Enter');
		await m.settle();
		expect([enter.defaultPrevented, picked, open.isOpen]).toEqual(
			takes ? [true, ['Two'], false] : [false, [], true]
		);
	});

	it.each(['before', 'after'] as const)(
		'takeKeys %s late rows land hands them the keys and keeps the rows on screen',
		async (when) => {
			let land = (_rows: readonly ActionRow[]) => {};
			const picked: string[] = [];
			const action = twoRows(picked, () => new Promise((resolve) => (land = resolve)));
			const m = await mountWith(action);
			const open = m.instance.openRows(action, RANGE, atOf('hover'));
			await m.settle();
			if (when === 'before') open.takeKeys();
			land(rowsNoting(picked));
			await m.settle();
			if (when === 'after') open.takeKeys();
			await m.settle();

			expect(rowLabels()).toEqual(['One', 'Two']);
			const down = press('ArrowDown');
			await m.settle();
			expect([down.defaultPrevented, litRow()]).toEqual([true, 1]);
		}
	);

	// Miss-analysis for the field: the claims row focused a control only, so the field route's own
	// read of the open menus was never asked under a card the pointer opened.
	it.each([
		{ at: 'a control', focused: '.editor-tail-row', paint: undefined },
		{ at: 'a field', focused: '.block-host input', paint: fieldInProse }
	])(
		'editor.claims reads the same: an Enter at $at is taken only by rows that take keys',
		async ({ focused, paint }) => {
			const action = twoRows([]);
			const m = await mountWith(action, paint);
			m.target.querySelector<HTMLElement>(focused)!.focus();
			expect(m.instance.__test.getKeyFocus(new KeyboardEvent('keydown')).at).toBe(
				focused.endsWith('input') ? 'field' : 'control'
			);
			const claimsEnter = () => m.instance.claims(new KeyboardEvent('keydown', { key: 'Enter' }));
			expect(claimsEnter()).toBe(false);

			const open = m.instance.openRows(action, RANGE, atOf('hover'));
			await m.settle();
			expect(claimsEnter()).toBe(false);
			open.takeKeys();
			await m.settle();
			expect(claimsEnter()).toBe(true);
		}
	);
});
