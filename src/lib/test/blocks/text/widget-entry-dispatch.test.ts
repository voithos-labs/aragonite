// @vitest-environment jsdom
// Entering a widget at a caret edge follows the kind's `revealSource` policy in two places, the
// block's caret-edge dispatch and the cross-block `enterEdgeWidget`: a kind that can show its
// source opens it at the edge the key came from, and one that cannot is selected, then stepped
// over. Covering both catches a change that fixes only one.
import { recordingWrite } from '#lib/test/harness/editor-actions.js';
import type { Commit } from './widget-selected-fixture';
import { beforeEach, describe, it, expect } from 'vitest';
import { createWidgetInteraction } from '#lib/components/blocks/text/widget-interaction.js';
import { createSelectionState } from '#lib/selection/selection-state.svelte.js';
import { domTextOffsetAtNode } from '#lib/browser/offsets.js';
import { asRawOffset } from '#lib/core/coordinate-spaces.js';
import type { BlockEditActions } from '#lib/action-contracts.js';
import { MATH_INLINE } from '#lib/test/support/latex-grammar.js';
import { installMathInline, mountWidgetBlock, widgetInteractionDeps } from './math-widget-fixture';
import { key, makeEdgeDispatch } from './edge-policy-fixture';
import { settleEditor } from '#lib/test/harness/settle.js';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { definePlugin, inline } from '#lib/plugin.js';

installMathInline();

const ATOMIC = 'atomic-chips/chip';
const atomicChips = definePlugin({
	name: 'atomic-chips',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		inlines: [
			inline({
				name: 'chip',
				label: 'Chip',
				prefix: '{{',
				match: /\{\{([^}\n]+)\}\}/,
				read: ([, name]) => ({ name }),
				sample: '{{chip}}',
				widget: { delete: 'whole', arrows: 'over', click: 'none' },
				draw: () => ({})
			})
		]
	})
});

// Mount a paragraph with one atomic widget between two prose text nodes, the shape
// TextEditableBlock renders. `widgetKind` selects the inline node the widget stands in for.
function mount(source: string, widgetKind: string) {
	const { node, el, inlineWidgets } = mountWidgetBlock(source, widgetKind);
	const widget = inlineWidgets[0];

	const commits: Commit[] = [];
	const selection = createSelectionState();
	const interaction = createWidgetInteraction(
		widgetInteractionDeps(
			{ node, el },
			{
				caretWriter: testCaretWriter,
				cursor: new Proxy({}, { get: () => () => {} }),
				selection,
				blockEdit: { updateBlockContent: recordingWrite() },
				focusActions: new Proxy({}, { get: () => () => {} }),
				setPendingCursor: () => {},
				ownsRange: () => false
			}
		)
	);

	// The caret-edge dispatch inside the block classifies the widget and calls the interaction's
	// entry, which makes the same choice the cross-block `enterEdgeWidget` does.
	const { dispatch } = makeEdgeDispatch(node, el, {
		blockEdit: {
			updateBlockContent: recordingWrite(({ index, raw, before, after }) =>
				commits.push({ index, raw, before, after })
			)
		} as unknown as BlockEditActions,
		isRevealing: () => interaction.isRevealing(),
		enterWidget: (w, fromTrailingEdge) => interaction.enterWidget(w, fromTrailingEdge)
	});

	// Raw offset of the collapsed caret, whichever node it sits in: at a text-node boundary the
	// browser may anchor in either neighbour, so the raw offset is what decides the direction.
	const caretRaw = () => {
		const sel = window.getSelection()!;
		return domTextOffsetAtNode(el, sel.anchorNode!, sel.anchorOffset);
	};
	return { interaction, dispatch, selection, widget, commits, caretRaw };
}

// ── Within-block: edge-policy dispatch ───────────────────────────────────────

describe('edge dispatch: reveal-capable kind opens the reveal', () => {
	for (const [label, keyName, offsetSide] of [
		['ArrowLeft at the trailing edge', 'ArrowLeft', 'end'],
		['Backspace at the trailing edge', 'Backspace', 'end'],
		['ArrowRight at the leading edge', 'ArrowRight', 'start'],
		['Delete at the leading edge', 'Delete', 'start']
	] as const) {
		it(`${label} reveals the source without selecting`, () => {
			const b = mount('Before $x^2$ after', MATH_INLINE);
			const offset = asRawOffset(offsetSide === 'end' ? b.widget.end : b.widget.start);
			expect(b.dispatch.handleKeydown(key(keyName), offset)).toBe(true);
			expect(b.interaction.isRevealing()).toBe(true);
			expect(b.selection.widget).toBeNull();
		});
	}

	it('places the caret at the trailing edge entering from the right', async () => {
		const b = mount('Before $x^2$ after', MATH_INLINE);
		b.dispatch.handleKeydown(key('ArrowLeft'), asRawOffset(b.widget.end));
		await settleEditor();
		expect(b.caretRaw()).toBe(b.widget.end);
	});

	it('places the caret at the leading edge entering from the left', async () => {
		const b = mount('Before $x^2$ after', MATH_INLINE);
		b.dispatch.handleKeydown(key('ArrowRight'), asRawOffset(b.widget.start));
		await settleEditor();
		expect(b.caretRaw()).toBe(b.widget.start);
	});
});

describe('edge dispatch: image kind keeps select-then-step', () => {
	it('ArrowLeft at the trailing edge selects, anchoring undo at the trailing edge', () => {
		const b = mount('lead ![cat](x.png)\n', 'image');
		expect(b.dispatch.handleKeydown(key('ArrowLeft'), asRawOffset(b.widget.end))).toBe(true);
		expect(b.interaction.isRevealing()).toBe(false);
		expect(b.selection.widget).toMatchObject({
			sourceStart: b.widget.start,
			preSelectOffset: b.widget.end
		});
	});

	it('ArrowRight at the leading edge selects, anchoring undo at the leading edge', () => {
		const b = mount('![cat](x.png) tail\n', 'image');
		expect(b.dispatch.handleKeydown(key('ArrowRight'), asRawOffset(b.widget.start))).toBe(true);
		expect(b.interaction.isRevealing()).toBe(false);
		expect(b.selection.widget).toMatchObject({
			sourceStart: b.widget.start,
			preSelectOffset: b.widget.start
		});
	});
});

// ── Atomic deleteGranularity: deleted whole in one key, with no select step ──

describe('edge dispatch: an atomic kind deletes whole on one press', () => {
	// A plugin widget that one key deletes shows `delete: 'whole'` holds for any kind, not just the
	// built-in entity.
	beforeEach(() => {
		useFixturePlugins([atomicChips]);
	});

	it('Backspace at the trailing edge removes the widget span through one CST edit', () => {
		const b = mount('Before {{x}} after', ATOMIC);
		expect(b.dispatch.handleKeydown(key('Backspace'), asRawOffset(b.widget.end))).toBe(true);
		expect(b.interaction.isRevealing()).toBe(false);
		expect(b.selection.widget).toBeNull();
		expect(b.commits).toHaveLength(1);
		expect(b.commits[0].after).toBe(b.widget.start);
		expect(b.commits[0].raw).not.toContain('{{x}}');
	});

	it('Delete at the leading edge removes the widget span the same way', () => {
		const b = mount('{{x}} tail', ATOMIC);
		expect(b.dispatch.handleKeydown(key('Delete'), asRawOffset(b.widget.start))).toBe(true);
		expect(b.commits).toHaveLength(1);
		expect(b.commits[0].raw).not.toContain('{{x}}');
	});
});

// ── Entity widget: the shipped atomic consumer ───────────────────────────────

describe('edge dispatch: entityReference deletes atomically', () => {
	// `a&copy;b` renders © as an atomic widget spanning raw [1,7). Nothing is overridden
	// here, so this covers the built-in entity policy the registry ships.
	it('Backspace at the trailing edge removes the whole entity in one commit', () => {
		const b = mount('a&copy;b', 'entityReference');
		expect(b.dispatch.handleKeydown(key('Backspace'), asRawOffset(b.widget.end))).toBe(true);
		expect(b.selection.widget).toBeNull();
		expect(b.commits).toHaveLength(1);
		expect(b.commits[0].raw).toBe('ab');
		expect(b.commits[0].after).toBe(b.widget.start);
	});

	it('Delete at the leading edge removes the whole entity the same way', () => {
		const b = mount('a&copy;b', 'entityReference');
		expect(b.dispatch.handleKeydown(key('Delete'), asRawOffset(b.widget.start))).toBe(true);
		expect(b.commits).toHaveLength(1);
		expect(b.commits[0].raw).toBe('ab');
	});
});

// ── Cross-block: enterEdgeWidget ─────────────────────────────────────────────

describe('enterEdgeWidget: cross-block landing dispatches on the same policy', () => {
	it('a trailing reveal-capable widget reveals instead of selecting', () => {
		const b = mount('tail $x^2$', MATH_INLINE);
		expect(b.interaction.enterEdgeWidget('end')).toBe(true);
		expect(b.interaction.isRevealing()).toBe(true);
		expect(b.selection.widget).toBeNull();
	});

	it('a leading reveal-capable widget reveals instead of selecting', () => {
		const b = mount('$x^2$ tail', MATH_INLINE);
		expect(b.interaction.enterEdgeWidget('start')).toBe(true);
		expect(b.interaction.isRevealing()).toBe(true);
		expect(b.selection.widget).toBeNull();
	});

	it('a trailing image widget selects, not reveals', () => {
		const b = mount('lead ![cat](x.png)\n', 'image');
		expect(b.interaction.enterEdgeWidget('end')).toBe(true);
		expect(b.interaction.isRevealing()).toBe(false);
		expect(b.selection.widget).toMatchObject({
			sourceStart: b.widget.start,
			preSelectOffset: b.widget.end
		});
	});
});
