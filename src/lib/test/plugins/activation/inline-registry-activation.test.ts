// @vitest-environment jsdom
// Miss-analysis: nothing scanned an inline trigger in an editor that left its plugin out (GH #266).
import { beforeEach, describe, expect, it } from 'vitest';
import { definePlugin, installPlugins } from '#lib/schema/plugin-install.js';
import { declarePluginInlineKind } from '#lib/schema/plugin-kind.js';
import { registerInlineSyntax } from '#lib/core/inline/scan/plugin-syntax.js';
import { registerInlineWidgetKind } from '#lib/core/inline/inline-widgets.js';
import { mintWidgetShell } from '#lib/core/inline/widget-shell.js';
import { parseInline } from '#lib/core/inline/index.js';
import { renderInlineNodes } from '#lib/core/inline-render.js';
import { type GrammarView } from '#lib/schema/block-openers.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import type { InlineNode } from '#lib/core/nodes.js';
import { grammarListing } from './grammar-listing';

const MARK = 'caret-mark';

const unlisted = definePlugin({
	name: 'unlisted',
	setup() {
		const kind = declarePluginInlineKind(MARK);
		registerInlineSyntax('^', (raw, pos, end) =>
			pos + 2 <= end ? { kind, start: pos, end: pos + 2 } : null
		);
		registerInlineWidgetKind(kind, {
			isWidget: () => true,
			view: () => ({})
		});
	}
});
const listed = definePlugin({ name: 'listed', setup() {} });

beforeEach(() => {
	installPlugins([listed, unlisted]);
});

const SOURCE = 'a ^x b';
const kindsIn = (grammar: GrammarView) =>
	parseInline(SOURCE, 0, SOURCE.length, undefined, grammar).map((n) => n.kind);

function renderMark(grammar: GrammarView): DocumentFragment {
	const node: InlineNode = { kind: MARK as InlineNode['kind'], start: 2, end: 4 };
	// The pool's part, standing in: a shell for any kind the render asks a view for.
	return renderInlineNodes([node], SOURCE, {
		grammar,
		acquireViewWidget: (widget) => mintWidgetShell(widget)
	});
}

describe("an unlisted plugin's inline syntax stays text", () => {
	it('does not run the recognizer in an editor that left the plugin out', () => {
		expect(kindsIn(grammarListing(['listed']))).toEqual(['text']);
	});

	it('runs it where every installed plugin is active', () => {
		expect(kindsIn(defaultGrammarView)).toContain(MARK);
	});
});

describe("an unlisted plugin's widget kind renders as its source", () => {
	it('builds no widget in an editor that left the plugin out', () => {
		const fragment = renderMark(grammarListing(['listed']));
		expect(fragment.querySelector('[data-inline-widget]')).toBeNull();
		expect(fragment.textContent).toBe('^x');
	});

	it('builds the widget where every installed plugin is active', () => {
		expect(renderMark(defaultGrammarView).querySelector('[data-inline-widget]')).not.toBeNull();
	});
});
