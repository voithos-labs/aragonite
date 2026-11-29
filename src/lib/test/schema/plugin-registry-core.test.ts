// Miss-analysis: each built-in registry kept its own set of reset-surviving keys, and only those two
// sets had tests, so a third registry needing a core entry had no shared route to test.
import { describe, expect, it } from 'vitest';
import { __resetSchemaRegistriesForTests } from '#lib/schema/registry-reset.js';
import { createPluginRegistry } from '#lib/schema/plugin-registry.js';
import { createBlockKindRegistry } from '#lib/schema/plugin-kind.js';

const registry = createPluginRegistry<string, string>({
	label: 'registerProbe',
	isBuiltin: () => false
});

// Never called: `npm run check` is the gate. A kind's entries answer to its declarer, so a kind
// registry offers no way to hand one to no plugin.
const typePins = (): void => {
	const kinds = createBlockKindRegistry<true>({ label: 'pin', isBuiltin: () => false });
	// @ts-expect-error a kind registry has no core registration
	kinds.registerCore('paragraph', true);
};
void typePins;

describe('a core registration', () => {
	it('survives the test reset, which drops an entry registered otherwise', () => {
		registry.registerCore('kept', 'core');
		registry.register('dropped', 'test');
		__resetSchemaRegistriesForTests();
		expect(registry.has('kept')).toBe(true);
		expect(registry.has('dropped')).toBe(false);
	});
});
