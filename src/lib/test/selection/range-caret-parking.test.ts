// @vitest-environment jsdom
// While the editor holds a range, the page's caret sits in the range's end if that end holds text,
// else its start if that does, else in the editor's hidden input, which takes focus and text.
// Miss-analysis: every parking test ended its range in text, so no route was seen writing the
// caret into a rule, outside every editable, which takes a phone's keyboard down.
import { describe, it, expect, afterEach } from 'vitest';
import { installDragListener } from '../../selection/drag-pointer';
import { applySelectionToDom } from '../../selection/native-bridge';
import { selectWholeDocument } from '../../selection/keyboard-extend';
import { createSelectionState, type SelectionState } from '../../selection/selection-state.svelte';
import type { EditorSelection, SelectionEndpoint } from '../../selection/primitives';
import { parse } from '../../core/parser';
import type { Document } from '../../core/nodes';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { rangeInputIn } from '#lib/test/harness/held-range-input.js';

/** The document drawn as the parking sites see it: each paragraph an editable holding its text, a
 *  rule an element with none, and the hidden input, all inside a root. */
function mount(source: string) {
	const doc = parse(source);
	const root = document.createElement('div');
	root.tabIndex = -1;
	const blocks = doc.children.map((node) => {
		const el = document.createElement('div');
		if (node.kind === 'paragraph') {
			el.setAttribute('contenteditable', 'true');
			el.textContent = 'raw' in node ? node.raw.trimEnd() : '';
		} else el.appendChild(document.createElement('hr'));
		root.appendChild(el);
		return el;
	});
	document.body.appendChild(root);
	const getBlockElByPath = (path: number[]) => blocks[path[0]] ?? null;
	return { doc, root, blocks, getBlockElByPath, heldRangeInput: rangeInputIn(root) };
}

type Mounted = ReturnType<typeof mount>;

/** Which block holds the page's caret, with focus on it, or `'input'` for focus on the hidden
 *  input with the caret in no block. */
function parkedAt({ blocks, heldRangeInput }: Mounted): number | 'input' | string {
	const live = document.getSelection();
	const inBlock = blocks.findIndex((el) => live?.anchorNode && el.contains(live.anchorNode));
	if (document.activeElement === heldRangeInput.el() && inBlock < 0) return 'input';
	const focused = blocks.findIndex((el) => el === document.activeElement);
	return focused >= 0 && focused === inBlock ? focused : `focus on ${focused}, caret in ${inBlock}`;
}

const DOC = 'alpha\n\n---\n\nomega\n';
const RULE_WHOLE: EditorSelection = {
	anchor: { path: [1], offset: 0 },
	focus: { path: [1], offset: 3 }
};
const HOLDS: { name: string; selection: EditorSelection; parks: number | 'input' }[] = [
	{
		name: 'text, then the rule',
		selection: { anchor: { path: [0], offset: 2 }, focus: { path: [1], offset: 3 } },
		parks: 0
	},
	{
		name: 'the rule, then text',
		selection: { anchor: { path: [1], offset: 0 }, focus: { path: [2], offset: 2 } },
		parks: 2
	},
	{ name: 'the rule alone, held whole', selection: RULE_WHOLE, parks: 'input' }
];

const whole = (path: number[]): SelectionEndpoint => ({ path, wholeBlock: true });

/** Each site that parks the caret for a range, run on one hold. */
const SITES: Record<string, (m: Mounted, s: SelectionState, held: EditorSelection) => void> = {
	'a drag ending'(m, selection, held) {
		const alone = held === RULE_WHOLE;
		const anchor = alone ? whole([1]) : held.anchor;
		selection.enterCrossBlock(anchor, alone ? whole([1]) : held.focus);
		installDragListener(
			{
				editorRoot: m.root,
				touch: 'browser',
				scrollContainer: m.root,
				selection,
				caretWriter: testCaretWriter,
				getBlockElByPath: m.getBlockElByPath,
				heldRangeInput: m.heldRangeInput
			},
			anchor,
			new MouseEvent('pointerdown') as unknown as PointerEvent
		);
		document.dispatchEvent(new MouseEvent('pointerup'));
	},
	'a restore'(m, selectionState, held) {
		applySelectionToDom(held, {
			selectionState,
			getBlockElByPath: m.getBlockElByPath,
			caretAt: (point) => selectionState.cellLandingFor(point),
			heldRangeInput: m.heldRangeInput,
			caretWriter: testCaretWriter,
			landCaret: () => false
		});
	}
};

afterEach(() => document.body.replaceChildren());

describe('where a held range parks the page caret', () => {
	for (const [site, run] of Object.entries(SITES)) {
		for (const hold of HOLDS) {
			it(`${site}, over ${hold.name}`, () => {
				const m = mount(DOC);
				const doc: Document = m.doc;
				run(m, createSelectionState({ getDoc: () => doc }), hold.selection);
				expect(parkedAt(m)).toBe(hold.parks);
			});
		}
	}

	const SELECT_ALL: { source: string; parks: number | 'input' }[] = [
		{ source: 'alpha\n\n---\n', parks: 0 },
		{ source: '---\n\nomega\n', parks: 1 },
		{ source: '---\n\n---\n', parks: 'input' }
	];
	for (const { source, parks } of SELECT_ALL) {
		it(`select all, over ${JSON.stringify(source)}`, () => {
			const m = mount(source);
			const selection = createSelectionState({ getDoc: () => m.doc });
			selectWholeDocument(selection, m.doc, {
				caretWriter: testCaretWriter,
				getBlockElByPath: m.getBlockElByPath,
				heldRangeInput: m.heldRangeInput
			});
			expect(selection.ownsRange).toBe(true);
			expect(parkedAt(m)).toBe(parks);
		});
	}
});
