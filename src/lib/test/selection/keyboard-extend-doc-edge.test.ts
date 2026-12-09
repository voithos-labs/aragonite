// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { extendFocusToDocEdge } from '../../selection/keyboard-extend';
import { parse } from '../../core/parser';
import { el, extendCtx, stateAt } from './extend-walk-env';

describe('extendFocusToDocEdge', () => {
	it("Ctrl+Shift+End extends to the end offset of the document's last leaf", () => {
		const doc = parse('alpha\n\nbeta\n\ngamma\n');
		const s = stateAt(doc, [1]);
		expect(extendFocusToDocEdge(extendCtx(s, doc), el(), [1], 'end')).toBe(true);
		expect(s.focus).toEqual({ path: [2], offset: 5 });
	});

	it("Ctrl+Shift+Home extends to the start of the document's first leaf", () => {
		const doc = parse('alpha\n\nbeta\n\ngamma\n');
		const s = stateAt(doc, [1]);
		expect(extendFocusToDocEdge(extendCtx(s, doc), el(), [1], 'start')).toBe(true);
		expect(s.focus).toEqual({ path: [0], offset: 0 });
	});

	// A document-edge target that resolves back onto the anchor's own leaf is a same-path range
	// the selection state refuses, so it collapses instead of turning invisibly cross-block.
	it('collapses when the edge resolves back onto the anchor leaf', () => {
		const doc = parse('alpha\n\nbeta\n');
		const s = stateAt(doc, [1]);
		expect(extendFocusToDocEdge(extendCtx(s, doc), el(), [1], 'end')).toBe(true);
		expect(s.ownsRange).toBe(false);
		expect(s.focus).toBeNull();
	});

	it.each([
		['start', '![img](u)\n\ntext\n\ntail\n', [2], { path: [1], offset: 0 }],
		['end', 'head\n\ntext\n\n![img](u)\n', [0], { path: [1], offset: 4 }]
	] as const)(
		'steps inward past a transparent edge leaf to the nearest text-bearing leaf (%s)',
		(to, source, from, focus) => {
			const doc = parse(source);
			const s = stateAt(doc, [...from]);
			expect(extendFocusToDocEdge(extendCtx(s, doc), el(), [...from], to)).toBe(true);
			expect(s.focus).toEqual(focus);
		}
	);
});
