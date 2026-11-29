// A blank descriptor `label` would render as an empty `aria-label`, an unnamed textbox, so both
// ways a label reaches the registry refuse it and name the kind.
import { describe, expect, it } from 'vitest';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';
import { augmentBuiltin, registerKindWithView } from '#lib/schema/block-kind-descriptor.js';
import { testView } from '#lib/test/harness/test-view.js';

const minimal = {
	gapEdges: 'none',
	mergeRole: 'not-mergeable',
	editable: true,
	supportsInline: false,
	view: testView()
} as const;

describe('a block kind label is never blank', () => {
	it('registerKindWithView throws on an empty or whitespace label, naming the kind', () => {
		const kind = declarePluginKind('blankLabelled');
		expect(() => registerKindWithView(kind, { ...minimal, label: '' })).toThrow(/"blankLabelled"/);
		expect(() => registerKindWithView(kind, { ...minimal, label: '  ' })).toThrow(/label/);
	});

	it('augmentBuiltin throws on a blank label too', () => {
		const kind = declarePluginKind('laterBlanked');
		registerKindWithView(kind, { ...minimal, label: 'Later' });
		expect(() => augmentBuiltin(kind, { label: '' })).toThrow(/"laterBlanked"/);
	});
});
