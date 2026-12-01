import { describe, it, expect } from 'vitest';
import { registerKindWithView, isBlockKindRegistered } from '../../schema/block-kind-descriptor';
import { testView } from '#lib/test/harness/test-view.js';
import { kindNamed } from '#lib/test/harness/test-kinds.js';

describe('registration probes', () => {
	it('reports a built-in kind as registered and an unknown name as not', () => {
		expect(isBlockKindRegistered('paragraph')).toBe(true);
		expect(isBlockKindRegistered('nope')).toBe(false);
	});

	it('flips from false to true across a plugin kind registration', () => {
		expect(isBlockKindRegistered('probeKind')).toBe(false);
		registerKindWithView(kindNamed('probeKind'), {
			gapEdges: 'none',
			mergeRole: 'not-mergeable',
			editable: false,
			supportsInline: false,
			view: testView()
		});
		expect(isBlockKindRegistered('probeKind')).toBe(true);
	});
});
