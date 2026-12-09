// @vitest-environment jsdom
// A render-primary leaf's hint judges its shown source only while that source is open: once it
// folds, an undo that empties the block brings the hint back without reopening it.
import { describe, it, expect, afterEach } from 'vitest';
import { OPENER_PRIORITIES } from '#lib/schema/opener-priorities.js';
import { svelteBlockView } from '#lib/components/svelte-block-view.js';
import { displayLength } from '#lib/core/lines.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	typeInto,
	type BlockLookup
} from '#lib/test/harness/mount-editor.svelte.js';
import { testLeaf } from '#lib/test/harness/test-kinds.js';
import { settleEditor } from '#lib/test/harness/settle.js';
import HintRevealBlock from './fixtures/HintRevealBlock.svelte';

installLayoutStubs();
afterEach(destroyMountedEditors);

const MARKER = '@@';

/** A one-line test kind spelled `@@ <body>`, whose body is what follows the marker and its space. */
const registerHintReveal = () =>
	testLeaf('hint-reveal', (kind) => ({
		opener: {
			priority: OPENER_PRIORITIES.thematicBreak - 5,
			interruptsParagraph: false,
			tryOpen: (ctx) =>
				ctx.lines[ctx.index].text.startsWith(MARKER)
					? {
							node: { kind, raw: ctx.lines[ctx.index].raw, leadingTrivia: ctx.leadingTrivia },
							consumed: 1
						}
					: null
		},
		view: svelteBlockView(HintRevealBlock),
		bodyRange: (node) =>
			node.raw.startsWith(`${MARKER} `)
				? { start: MARKER.length + 1, end: displayLength(node.raw) }
				: null
	}));

describe('placeholder: a folded render-primary leaf', () => {
	it('an undo while folded brings the hint back, judged against the node', async () => {
		registerHintReveal();
		const editor = mountEditor<BlockLookup>({
			source: `${MARKER} \n`,
			placeholder: (block) => block.kind,
			scrollMode: 'host'
		});
		const folded = () =>
			editor.target.querySelector('.hint-rendered-block')?.getAttribute('data-folded-hint');
		expect(folded()).toBe('hint-reveal');

		editor.instance.__test.getBlockComponent([0]).focus?.(3);
		await editor.settle();
		const source = editor.target.querySelector<HTMLElement>('.hint-source-block')!;
		typeInto(source, `${MARKER} x`);
		await editor.settle();
		source.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		await settleEditor();
		expect(editor.source()).toBe(`${MARKER} x\n`);
		expect(folded()).toBe('');

		editor.instance.run('history.undo');
		await editor.settle();
		expect(editor.source()).toBe(`${MARKER} \n`);
		expect(folded()).toBe('hint-reveal');
	});
});
