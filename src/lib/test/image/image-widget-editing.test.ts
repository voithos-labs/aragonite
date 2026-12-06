// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import type { InlineNode } from '../../core/nodes';
import type { InlineWidgetEditingContext } from '../../core/inline/inline-widgets';
import { imageWidgetOnSelectedKey } from '../../components/image/image-widget-editing';
import { drawnPicture } from '../blocks/text/widget-selected-fixture';

function contextFor(
	raw: string,
	inline: InlineNode,
	presentationMode: 'source' | 'reading' = 'source',
	shown = inline.width ?? 400
) {
	const commit = vi.fn();
	const ctx: InlineWidgetEditingContext = {
		node: { kind: 'paragraph', leadingTrivia: '', raw },
		inline,
		widgetStart: inline.start,
		widgetEnd: inline.end,
		index: 0,
		preSelectOffset: inline.start,
		editorContentWidth: 800,
		widgetEl: drawnPicture(inline.start, shown),
		presentationMode,
		updateContent: commit
	};
	return { ctx, commit };
}

function shiftArrow(key: 'ArrowLeft' | 'ArrowRight'): KeyboardEvent {
	return new KeyboardEvent('keydown', { key, shiftKey: true });
}

describe('imageWidgetOnSelectedKey: Shift+Arrow keyboard resize', () => {
	// Miss-analysis: every keyboard row started from a `|400` hint, where the written width and the
	// one on screen agree, so a route that stepped from a 400 fallback read right.
	it.each([
		['grows', 'ArrowRight', 600, '![a|620](x)'],
		['shrinks', 'ArrowLeft', 600, '![a|580](x)'],
		['shrinks a small one', 'ArrowLeft', 200, '![a|180](x)']
	] as const)('%s an unsized image from the width it shows', (_name, key, shown, written) => {
		const image: InlineNode = { kind: 'image', start: 0, end: 7, alt: 'a', url: 'x' };
		const { ctx, commit } = contextFor('![a](x)', image, 'source', shown);
		expect(imageWidgetOnSelectedKey(shiftArrow(key), ctx)).toBe(true);
		expect(commit).toHaveBeenCalledWith(written, 0, written.length);
	});

	it('steps a sized image from the narrower width the column shows', () => {
		const image: InlineNode = { kind: 'image', start: 0, end: 12, alt: 'a', url: 'x', width: 1000 };
		const { ctx, commit } = contextFor('![a|1000](x)', image, 'source', 700);
		expect(imageWidgetOnSelectedKey(shiftArrow('ArrowLeft'), ctx)).toBe(true);
		expect(commit).toHaveBeenCalledWith('![a|680](x)', 0, 11);
	});

	it('caps a growing image at the editor content width, as a drag does', () => {
		const image: InlineNode = { kind: 'image', start: 0, end: 7, alt: 'a', url: 'x' };
		const { ctx, commit } = contextFor('![a](x)', image, 'source', 790);
		expect(imageWidgetOnSelectedKey(shiftArrow('ArrowRight'), ctx)).toBe(true);
		expect(commit).toHaveBeenCalledWith('![a|800](x)', 0, 11);
	});

	it('takes the key and writes nothing for a picture with no layout', () => {
		const image: InlineNode = { kind: 'image', start: 0, end: 7, alt: 'a', url: 'x' };
		const { ctx, commit } = contextFor('![a](x)', image, 'source', 0);
		expect(imageWidgetOnSelectedKey(shiftArrow('ArrowRight'), ctx)).toBe(true);
		expect(commit).not.toHaveBeenCalled();
	});

	it('holds at the keyboard floor when shrinking a small image', () => {
		const { ctx, commit } = contextFor('![a|40](x)', {
			kind: 'image',
			start: 0,
			end: 10,
			alt: 'a',
			url: 'x',
			width: 40
		});
		expect(imageWidgetOnSelectedKey(shiftArrow('ArrowLeft'), ctx)).toBe(true);
		expect(commit).toHaveBeenCalledWith('![a|32](x)', 0, 10);
	});

	it('scales a locked height alongside the width', () => {
		const { ctx, commit } = contextFor('![a|400x300](x)', {
			kind: 'image',
			start: 0,
			end: 15,
			alt: 'a',
			url: 'x',
			width: 400,
			height: 300
		});
		expect(imageWidgetOnSelectedKey(shiftArrow('ArrowRight'), ctx)).toBe(true);
		expect(commit).toHaveBeenCalledWith('![a|420x315](x)', 0, 15);
	});

	it('preserves the reference form instead of inlining the resolved url', () => {
		const { ctx, commit } = contextFor('![cat|300][shot]', {
			kind: 'image',
			start: 0,
			end: 16,
			alt: 'cat',
			url: 'resolved.png',
			width: 300,
			label: 'shot'
		});
		expect(imageWidgetOnSelectedKey(shiftArrow('ArrowRight'), ctx)).toBe(true);
		expect(commit).toHaveBeenCalledWith('![cat|320][shot]', 0, 16);
	});

	it('declines in reading mode and commits nothing', () => {
		const { ctx, commit } = contextFor(
			'![a](x)',
			{ kind: 'image', start: 0, end: 7, alt: 'a', url: 'x' },
			'reading'
		);
		expect(imageWidgetOnSelectedKey(shiftArrow('ArrowRight'), ctx)).toBe(false);
		expect(commit).not.toHaveBeenCalled();
	});

	it('ignores a key without Shift and commits nothing', () => {
		const { ctx, commit } = contextFor('![a](x)', {
			kind: 'image',
			start: 0,
			end: 7,
			alt: 'a',
			url: 'x'
		});
		expect(imageWidgetOnSelectedKey(new KeyboardEvent('keydown', { key: 'ArrowRight' }), ctx)).toBe(
			false
		);
		expect(commit).not.toHaveBeenCalled();
	});
});
