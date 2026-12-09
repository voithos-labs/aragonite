import { describe, expect, it } from 'vitest';
import {
	flushPendingRegistrationChecks,
	hasPendingRegistrationChecks
} from '#lib/schema/registration-checks.js';
import {
	registerKindWithView,
	type BlockKindRegistration
} from '#lib/schema/block-kind-descriptor.js';
import type { BlockOpener } from '#lib/schema/block-openers.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';
import { testView } from '#lib/test/harness/test-view.js';
import { kindNamed } from '#lib/test/harness/test-kinds.js';

// The interrupt scan reads the same records as the opener list, so it drains pending registration
// checks as the opener read does.

const leaf: BlockKindRegistration = {
	view: testView(),
	gapEdges: 'none',
	mergeRole: 'not-mergeable',
	editable: true,
	supportsInline: false
};

const opener = (priority: number): BlockOpener => ({
	priority,
	tryOpen: () => null,
	interruptsParagraph: false
});

describe('the interrupt scan as a read of the grammar', () => {
	it('drains pending registration checks like the opener read', () => {
		flushPendingRegistrationChecks();
		const kind = kindNamed('interrupt-flushed');
		registerKindWithView(kind, { ...leaf, opener: opener(9201) });
		expect(hasPendingRegistrationChecks()).toBe(true);

		defaultGrammarView.interruptsParagraph('# h');

		expect(hasPendingRegistrationChecks()).toBe(false);
	});
});
