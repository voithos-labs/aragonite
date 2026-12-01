// A plugin package that resolves its own copy of the core defines its value against that copy,
// which the editor never reads; installing it warns in dev instead of failing quietly (G1.166).
// Miss-analysis: every plugin test defined and installed through one module graph, so two copies of
// the core never met.
import { describe, it, expect, vi } from 'vitest';
import { definePluginUnit, installPluginList, type PluginList } from '#lib/schema/plugin-unit.js';
import { takeDevWarns } from '#lib/test/support/warn-gate.js';

const TAG = 'invariant:plugin-one-core-copy';
const tagsOf = () => takeDevWarns().map((warn) => warn.tag);

const spec = (name: string) => ({ name, version: '1.0.0', editor: '*', contributes: () => ({}) });

const install = (plugins: PluginList) =>
	installPluginList(plugins, ({ cause }) => {
		throw cause;
	});

/** The value maker from a second copy of the core: the module graph loaded again from scratch. */
async function secondCopyDefine(): Promise<typeof definePluginUnit> {
	vi.resetModules();
	return (await import('#lib/schema/plugin-unit.js')).definePluginUnit;
}

describe('G1.166 a plugin defined by another copy of the core warns at install', () => {
	it('warns for a plugin another copy defined', async () => {
		const defineElsewhere = await secondCopyDefine();
		install([defineElsewhere(spec('from-another-copy'))]);
		expect(tagsOf()).toEqual([TAG]);
	});

	it('stays quiet for a plugin this copy defined', () => {
		install([definePluginUnit(spec('from-this-copy'))]);
		expect(tagsOf()).toEqual([]);
	});
});
