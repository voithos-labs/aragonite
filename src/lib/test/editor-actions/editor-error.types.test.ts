// What a host's `error` listener reads, less the members whose producers went: each
// `@ts-expect-error` fails `npm run check` the day its member comes back. The rows are type-checked.
// Miss-analysis: `origin` and `context` were pinned nowhere, so a member with no producer stayed.
import { expect, it } from 'vitest';
import type { EditorError } from '#lib/editor-events.js';

function pins(error: EditorError) {
	// @ts-expect-error no origin reports a decoration
	const decoration: EditorError['origin'] = 'decoration';
	// @ts-expect-error no error names a source: a plugin's names the plugin
	const source = error.context?.source;
	return [decoration, source, error.context?.plugin];
}

it('compiles the pins above', () => {
	expect(pins).toBeTypeOf('function');
});
