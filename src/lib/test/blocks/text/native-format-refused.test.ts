// @vitest-environment jsdom
// The browser's own character formatting never reaches a block's DOM: the editor writes its marks
// as bytes, so the input is refused and runs the command its chord binds, as the key would.
// Miss-analysis: every format row pressed a chord the editor binds, so no row sent an input with
// no key behind it (a script's `execCommand` in WebKit), which the surface refused as a key's own.
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import TextEditableBlock from '#lib/components/blocks/text/TextEditableBlock.svelte';
import { parse } from '#lib/core/parser.js';
import { makeStubBlockEdit } from '../../harness/editor-actions';
import { editorMountContext } from '../../harness/mount-context';
import { dispatchBeforeInput } from '../../harness/insertion-routes';

function mountParagraph() {
	const target = document.createElement('div');
	document.body.appendChild(target);
	const doc = parse('hello world\n');
	const blockEdit = makeStubBlockEdit();
	const instance = mount(TextEditableBlock, {
		target,
		props: { node: doc.children[0], index: 0, myPath: [0] },
		context: editorMountContext({ blockEdit, doc: { doc: () => doc } })
	});
	flushSync();
	const el = target.querySelector('.text-editable-block') as HTMLElement;
	el.focus();
	return { instance, blockEdit, el };
}

let mounted: ReturnType<typeof mountParagraph>;
afterEach(async () => {
	if (mounted) await unmount(mounted.instance);
	document.body.innerHTML = '';
});

const written = () => mounted.blockEdit.updateBlockContent.mock.calls.map((call) => call[1]);

describe('the browser’s own character formatting', () => {
	it.each([
		['formatBold', '**hello** world\n'],
		['formatItalic', '*hello* world\n']
	])('%s is refused and runs its chord’s command', (inputType, bytes) => {
		mounted = mountParagraph();
		mounted.instance.setSelection(0, 5);
		const e = dispatchBeforeInput(mounted.el, inputType);
		expect(e.defaultPrevented).toBe(true);
		expect(written()).toEqual([bytes]);
	});

	it.each(['formatUnderline', 'formatStrikeThrough', 'formatSuperscript', 'formatSubscript'])(
		'%s, which no chord of the keymap binds, is refused and writes nothing',
		(inputType) => {
			mounted = mountParagraph();
			mounted.instance.setSelection(0, 5);
			expect(dispatchBeforeInput(mounted.el, inputType).defaultPrevented).toBe(true);
			expect(written()).toEqual([]);
		}
	);

	it('an input that formats no characters is left to the browser', () => {
		mounted = mountParagraph();
		mounted.instance.setSelection(0, 5);
		expect(dispatchBeforeInput(mounted.el, 'formatSetBlockTextDirection').defaultPrevented).toBe(
			false
		);
	});
});
