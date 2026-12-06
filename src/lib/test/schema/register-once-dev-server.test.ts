// On a dev server a registration that meets a taken key replaces only the editor's own entry, as
// Vite re-evaluating an editor module does; any other duplicate throws there too.
// Miss-analysis: every registration test ran under Vitest's test flag, so nothing exercised a
// duplicate the way an app's dev server meets one.
import { describe, it, expect, beforeEach } from 'vitest';
import { configureEditorEnv } from '#lib/testing.js';
import { createPluginRegistry } from '#lib/schema/plugin-registry.js';
import { getBlockKindDescriptor, registerKindWithView } from '#lib/schema/block-kind-descriptor.js';
import { testView } from '#lib/test/harness/test-view.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';

beforeEach(() => configureEditorEnv({ isDev: true, isTest: false }));

describe('a duplicate on a dev server', () => {
	it('replaces an editor-owned entry, with a note', () => {
		const registry = createPluginRegistry<string, number>({
			label: 'probe',
			isBuiltin: () => false
		});
		registry.registerCore('core-key', 1);
		expect(() => registry.registerCore('core-key', 2)).not.toThrow();
		expect(registry.get('core-key')).toBe(2);
		expect(takeDevWarns().map((w) => w.tag)).toEqual(['registry']);
	});

	// Miss: every duplicate row used a non-built-in key, so a built-in key re-registered from
	// outside the editor's own bootstraps, which the replacement could wave through by key, never ran.
	it("throws for a built-in key registered outside the editor's own, leaving the built-in", () => {
		const before = getBlockKindDescriptor('paragraph');
		const rival = () =>
			registerKindWithView('paragraph', {
				gapEdges: 'none',
				mergeRole: 'not-mergeable',
				editable: true,
				supportsInline: false,
				view: testView()
			});
		expect(rival).toThrow(/already registered/);
		expect(getBlockKindDescriptor('paragraph')).toBe(before);
	});
});
