// @vitest-environment jsdom
// Mounts the kind-to-component dispatch once per class of kind, so a mis-wired registry
// or a lost fallback fails here as a block that did not render rather than reaching review.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { registerBuiltInBlocks } from '#lib/components/built-in-blocks.js';
import { svelteBlockView } from '#lib/components/svelte-block-view.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import type { PluginList } from '#lib/schema/plugin-unit.js';
import { MEMO_KIND, memoPlugin } from '../../../routes/test/plugins/memo/memo-plugin';
import RecordingBlock from './fixtures/RecordingBlock.svelte';
import { mountBlockHost } from './mount-host';
import type { MountedHost } from './mount-host';
import { headless } from '#lib/testing.js';
import { allowDevWarns } from '#lib/test/support/warn-gate.js';
import { testLeaf } from '#lib/test/harness/test-kinds.js';
import { definePlugin, installPlugins } from '#lib/schema/plugin-install.js';
import type { PluginBlockKind } from '#lib/core/nodes.js';

// The harness mounts BlockHost without the component layer, so unregistered kinds render raw.
afterEach(() => allowDevWarns(['block-host']));

beforeAll(() => {
	headless();
	registerBuiltInBlocks();
});

let mounted: MountedHost | null = null;
afterEach(async () => {
	if (mounted) await mounted.dispose();
	mounted = null;
});

// One source per kind class the dispatcher distinguishes, with the selector its
// registered component owns.
const KIND_CLASSES: Array<{ label: string; source: string; kind: string; selector: string }> = [
	{ label: 'prose leaf', source: 'hello\n', kind: 'paragraph', selector: '.paragraph-block' },
	{
		label: 'code',
		source: '```js\nlet a = 1;\n```\n',
		kind: 'fencedCode',
		selector: '.code-block'
	},
	{ label: 'container', source: '> quoted\n', kind: 'blockquote', selector: '.blockquote-block' },
	{
		label: 'table',
		source: '| A | B |\n| --- | --- |\n| 1 | 2 |\n',
		kind: 'table',
		selector: '[role="table"]'
	},
	{ label: 'rule', source: '---\n', kind: 'thematicBreak', selector: '.thematic-break-block' }
];

describe('BlockHost dispatches each kind class to its registered component', () => {
	for (const { label, source, kind, selector } of KIND_CLASSES) {
		it(`renders the ${label} component and tags the host with its kind`, () => {
			mounted = mountBlockHost(parse(source));

			expect(mounted.el.dataset.blockKind).toBe(kind);
			expect(mounted.el.querySelector(selector)).not.toBeNull();
			// The raw-editable fallback is the failure mode this rules out: it also
			// renders, so "something rendered" would pass for a lost registration.
			expect(mounted.el.querySelector('.raw-block')).toBeNull();
		});
	}

	it('applies the registry’s extraProps, which only the dispatcher can deliver', () => {
		mounted = mountBlockHost(parse('### three\n'));

		expect(mounted.el.querySelector('.heading-3')).not.toBeNull();
	});

	it('renders a plugin kind’s registered component, same as a built-in', () => {
		// Positive control for the fallback pair below: "no component rendered" only
		// means something once a plugin kind is shown to render one.
		const kind = testLeaf('host-plugin', { view: svelteBlockView(RecordingBlock) });
		const doc = parse('plugin text\n');
		doc.children[0].kind = kind;

		mounted = mountBlockHost(doc);

		expect(mounted.el.querySelector('.recording-block')?.textContent).toBe('plugin text\n');
		expect(mounted.el.querySelector('.raw-block')).toBeNull();
	});

	it('addresses the block by its parent path plus its index', () => {
		const doc = parse('one\n\ntwo\n');
		mounted = mountBlockHost(doc, { index: 1, parentPath: [4, 2] });

		expect(mounted.el.dataset.blockPath).toBe('[4,2,1]');
	});
});

describe('BlockHost falls back to a raw-editable surface when no component resolves', () => {
	it('renders a kind whose plugin threw during setup, with its view registered', () => {
		let kind: PluginBlockKind | undefined;
		const broken = definePlugin({
			name: 'host-broken',
			setup() {
				kind = testLeaf('host-orphan', { view: svelteBlockView(RecordingBlock) });
				throw new Error('setup fails after registering');
			}
		});
		expect(() => installPlugins([broken])).toThrow(/setup fails/);
		const doc = parse('orphan text\n');
		doc.children[0].kind = kind!;

		mounted = mountBlockHost(doc);

		expect(mounted.el.querySelector('.recording-block')).toBeNull();
		expect(mounted.el.querySelector('.raw-block')?.textContent).toBe('orphan text');
	});

	// An editor's plugin list reaches BlockHost through that editor's own grammar: a host reading
	// the one another editor installed the plugin into would still draw it.
	it.each([
		['does not list', [], null],
		['lists', [memoPlugin], '.memo-block']
	] as [string, PluginList, string | null][])(
		'renders a kind as its own drawing only where this instance %s its plugin',
		(_, plugins, drawn) => {
			const read = (list: PluginList) =>
				listGrammar(list, ({ cause }) => {
					throw cause;
				}).grammar;
			read([memoPlugin]);
			const grammar = read(plugins);
			const doc = parse('%%a memo\n');
			doc.children[0].kind = MEMO_KIND as PluginBlockKind;

			mounted = mountBlockHost(doc, {}, { services: { grammar } });

			if (drawn) expect(mounted.el.querySelector(drawn)).not.toBeNull();
			expect(mounted.el.querySelector('.raw-block')?.textContent ?? null).toBe(
				drawn ? null : '%%a memo'
			);
		}
	);
});
