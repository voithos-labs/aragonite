// @vitest-environment jsdom
// A widget takes text typed at or past its end when its own last character typed there joins its
// claim: a construct with no closer does, one that ends in a closer does not.
// Miss-analysis: every reveal row put the caret strictly inside a widget, and every kind on the
// list but the tag ends in a closer, so no row asked what a caret at an open construct's end is.
import { beforeEach, describe, expect, it } from 'vitest';
import { definePlugin, directives, inline } from '#lib/plugin.js';
import { fixtureReading, useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { widgetTakesTextAt, widgetsIn } from '#lib/components/blocks/text/widget-adjacency.js';
import { makeBlockNode } from '#lib/core/nodes.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { latex, type MathRenderer } from '#packages/latex/src/index.js';
import { tagsPlugin } from '../../../../routes/test/plugins/tags/tag-plugin';
import { wikiLinksPlugin } from '../../../../routes/test/plugins/wikilinks/link-plugin';

// A claim that grows on digits alone, where a probe typing a letter would read it as closed.
const issue = inline({
	name: 'issue',
	label: 'Issue',
	prefix: '%',
	match: /%\d+/,
	read: (claim) => ({ n: claim.slice(1) }),
	sample: '%12',
	widget: { delete: 'select-first', arrows: 'into', click: 'source' },
	draw: (el) => {
		el.textContent = 'issue';
		return {};
	}
});
const issues = definePlugin({
	name: 'issues',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ inlines: [issue] })
});

const stubRenderer: MathRenderer = () => ({ dom: document.createElement('span') });

beforeEach(() => {
	useFixturePlugins([
		tagsPlugin,
		wikiLinksPlugin(),
		footnotes,
		latex({ renderer: stubRenderer }),
		directives,
		issues
	]);
});

/** Whether the widget starting at `start` in `raw` takes text typed at `at`. */
function takes(raw: string, start: number, at: number): boolean {
	const node = makeBlockNode({ kind: 'paragraph', leadingTrivia: '', raw });
	const reading = fixtureReading();
	const widget = widgetsIn(node, reading).find((w) => w.start === start);
	if (!widget) throw new Error(`no widget at ${start} in ${JSON.stringify(raw)}`);
	return widgetTakesTextAt(node, widget, at, reading);
}

describe('at the end of a construct with no closer', () => {
	it.each([
		['a tag', 'see #hey here\n', 8],
		['a tag one letter long', 'see #h here\n', 6],
		['a claim that grows on digits alone', 'see %123 here\n', 8]
	])('%s takes the text', (_, raw, end) => {
		expect(takes(raw, 4, end)).toBe(true);
	});

	it('a nested tag’s separator, typed past the name, still belongs to it', () => {
		expect(takes('see #work/\n', 4, 10)).toBe(true);
	});

	it.each([
		['a space', 'see #hey x\n'],
		['a full stop', 'see #hey.x\n']
	])('a caret past %s has left it', (_, raw) => {
		expect(takes(raw, 4, 9)).toBe(false);
	});
});

describe.each([
	['a footnote reference', 'see [^a] here\n', 8],
	['a wikilink', 'see [[Meeting notes]] here\n', 21],
	['a text directive', 'see :abbr[HTML] here\n', 15],
	['inline math', 'see $x$ here\n', 7]
])('at the end of %s', (_, raw, end) => {
	it('the closer keeps the text out', () => {
		expect(takes(raw, 4, end)).toBe(false);
	});
});
