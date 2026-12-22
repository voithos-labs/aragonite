// @vitest-environment jsdom
// Every block kind the registries know either shows the `placeholder` hint when empty, proven by
// mounting it, or says why it is never asked, so a new kind cannot skip it.
import { describe, it, expect, afterEach } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	surfaceAt,
	type BlockLookup,
	type MountedEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { bundledPluginDirs, PLUGIN_VALUE_DIRS } from '../invariants/lint/scan-source';
import { getAllRegisteredKinds } from '#lib/schema/block-kind-descriptor.js';
import type { PlaceholderBlock, PluginsProp } from '#lib';
import { admonitions } from '#packages/admonitions/src/index.js';
import { carousel } from '#packages/carousel/src/index.js';
import { details } from '#packages/details/src/index.js';
import { emoji } from '#packages/emoji/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { highlightOccurrences } from '#packages/highlight-occurrences/src/index.js';
import { latex } from '#packages/latex/src/index.js';
import { mermaid } from '#packages/mermaid/src/index.js';
import { parrot } from '#packages/parrot/src/index.js';
import { slashCommands } from '#packages/slash-commands/src/index.js';
import { toc } from '#packages/toc/src/index.js';

installLayoutStubs();
afterEach(destroyMountedEditors);

/** Every bundled plugin by its directory, so a plugin added on disk fails until it is listed. */
const BUNDLED: Record<string, () => PluginsProp[number]> = {
	admonitions: () => admonitions,
	carousel: () => carousel,
	details: () => details,
	emoji: () => emoji,
	footnotes: () => footnotes,
	'highlight-occurrences': () => highlightOccurrences,
	latex: () => latex,
	mermaid: () => mermaid,
	parrot: () => parrot,
	'slash-commands': () => slashCommands,
	toc: () => toc
};

/** A kind that can be empty: the source holding one empty block of it and that block's path, and
 *  for a block that shows its source only while edited, the caret offset that opens it. */
const EMPTY_FIXTURES: Record<string, { source: string; path: number[]; openAt?: number }> = {
	paragraph: { source: '\n', path: [0] },
	heading: { source: '# \n', path: [0] },
	fencedCode: { source: '```\n\n```\n', path: [0] },
	directiveLeaf: { source: '::spoiler\n', path: [0] },
	directiveOpenerLine: { source: ':::note\n\nbody\n\n:::\n', path: [0, 0] },
	'details/details.title': {
		source: '<details>\n<summary></summary>\n\nbody\n\n</details>\n',
		path: [0, 0]
	},
	'latex/block': { source: '$$\n\n$$\n', path: [0], openAt: 3 },
	'parrot/parrot': { source: '%%parrot\n', path: [0], openAt: 8 }
};

const CONTAINER = 'a container: its empty child blocks are asked under their own kinds';
const NO_BLANK_FORM = 'the grammar gives it no blank form: the bytes that open it are its content';

/** A kind that never shows the hint, and why. */
const NEVER_ASKED: Record<string, string> = {
	setextHeading: 'an underline under no text is not a setext heading',
	thematicBreak: 'all marker: nothing is typed into a divider',
	indentedCode: 'an indented code block starts at its first non-blank line',
	htmlBlock: NO_BLANK_FORM,
	linkReferenceDefinition: NO_BLANK_FORM,
	'toc/toc': NO_BLANK_FORM,
	unrecognized: 'no opener produces it, and it keeps the bytes it was given',
	table: 'its cells are not blocks and are not asked',
	tableRow: 'rendered inside its table, whose cells are not asked',
	tableCell: 'a cell is not a block and is not asked',
	blockquote: CONTAINER,
	list: CONTAINER,
	listItem: CONTAINER,
	directiveContainer: CONTAINER,
	'admonitions/admonition': CONTAINER,
	'admonitions/alert': CONTAINER,
	'carousel/carousel': CONTAINER,
	'details/details': CONTAINER,
	'footnotes/definition': CONTAINER,
	'mermaid/diagram': 'edited in its own textarea, which is not the shared editable element'
};

function mountWithEveryPlugin(source: string): MountedEditor<BlockLookup> {
	return mountEditor<BlockLookup>({
		source,
		plugins: Object.values(BUNDLED).map((plugin) => plugin()),
		placeholder: (block: PlaceholderBlock) => block.kind
	});
}

describe('placeholder: every registered kind', () => {
	it('enrolls every bundled plugin directory', () => {
		expect([...Object.keys(BUNDLED), ...PLUGIN_VALUE_DIRS].sort()).toEqual(bundledPluginDirs());
	});

	it('names every registered kind once, as one that shows the hint or one never asked', () => {
		mountWithEveryPlugin('\n');
		const named = [...Object.keys(EMPTY_FIXTURES), ...Object.keys(NEVER_ASKED)];
		expect(new Set(named).size, 'a kind named in both tables').toBe(named.length);
		expect(
			[...getAllRegisteredKinds()].sort(),
			'a registered kind with no empty fixture and no reason it is never asked'
		).toEqual(named.sort());
	});

	it.each(Object.entries(EMPTY_FIXTURES))(
		'an empty %s block shows the hint its kind asked for',
		async (kind, { source, path, openAt }) => {
			const editor = mountWithEveryPlugin(source);
			if (openAt !== undefined) {
				editor.instance.__test.getBlockComponent(path).focus?.(openAt);
				await editor.settle();
			}
			const el = surfaceAt(editor, path);
			expect(el.getAttribute('data-placeholder')).toBe(kind);
			expect(el.getAttribute('aria-placeholder')).toBe(kind);
		}
	);
});
