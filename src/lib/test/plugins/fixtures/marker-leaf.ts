// A test kind whose `@@ ` line is one block drawn by a view a suite hands it. Every editor reads it,
// as it reads a built-in, until the setup file's reset clears it after the test.
import type { BlockView } from '#lib/schema/block-view.js';
import type { PluginBlockKind } from '#lib/core/nodes.js';
import { testLeaf } from '#lib/test/harness/test-kinds.js';

export const MARKER_LINE = '@@ ';

/** Registers the `@@ ` line kind drawn by `view` for the current test, and returns it. */
export function markerLeaf(view: BlockView, name = 'dom-view-leaf'): PluginBlockKind {
	return testLeaf(name, (kind) => ({
		opener: {
			priority: 25,
			interruptsParagraph: false,
			tryOpen: (ctx) =>
				ctx.line.text.startsWith(MARKER_LINE)
					? { node: { kind, leadingTrivia: ctx.leadingTrivia, raw: ctx.line.raw }, consumed: 1 }
					: null
		},
		view
	}));
}
