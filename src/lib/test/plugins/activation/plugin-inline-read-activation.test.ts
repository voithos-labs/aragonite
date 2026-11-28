// @vitest-environment jsdom
// Miss-analysis: no plugin test ran in an editor whose `plugins` prop left something out.
import { afterEach, describe, expect, it } from 'vitest';
import { grammar } from '#lib/plugin.js';
import { assignFootnoteNumbers, footnotes } from '#packages/footnotes/src/index.js';
import { latex } from '#packages/latex/src/index.js';
import { toc } from '#packages/toc/src/index.js';
import type { PluginsProp } from '#lib/schema/plugin-install.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';

const LATEX = latex({ renderer: () => ({ dom: document.createElement('span') }) });

afterEach(destroyMountedEditors);

describe('footnote numbering reads its editor’s inline syntax', () => {
	const SOURCE = 'a $[^x]$ b\n\n[^x]: note\n';

	it('numbers a reference inside dollars the editor draws as text', () => {
		expect(assignFootnoteNumbers(grammar([footnotes]).parse(SOURCE)).get('x')).toBe(1);
	});

	it('skips it where the editor reads the dollars as math', () => {
		expect(assignFootnoteNumbers(grammar([footnotes, LATEX]).parse(SOURCE)).has('x')).toBe(false);
	});
});

describe('toc labels read their editor’s inline syntax', () => {
	const SOURCE = '# Title $*x*$\n\n[[toc]]\n';
	async function labelIn(plugins: PluginsProp) {
		installLayoutStubs();
		const m = mountEditor({ source: SOURCE, plugins });
		await m.settle();
		return m.target.querySelector('.toc-block-item')?.textContent?.trim();
	}

	it('drops the emphasis markers where latex is left out', async () => {
		expect(await labelIn([toc])).toBe('Title $x$');
	});

	it('keeps the math source where latex is listed', async () => {
		expect(await labelIn([toc, LATEX])).toBe('Title $*x*$');
	});
});
