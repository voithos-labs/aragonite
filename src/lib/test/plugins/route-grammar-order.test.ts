// @vitest-environment jsdom
// The harness memo takes `%%` lines, so it has to leave `%%parrot` to the parrot where one editor
// runs both (the harness's parrot seed).
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { __resetSchemaRegistriesForTests } from '#lib/schema/registry-reset.js';
import { parrot } from '#packages/parrot/src/index.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { memoPlugin } from '../../../routes/test/plugins/memo/memo-plugin';

describe('an editor running the harness memo and the parrot', () => {
	beforeAll(() => installLayoutStubs());
	afterEach(destroyMountedEditors);

	it('gives each its own marker', async () => {
		__resetSchemaRegistriesForTests();
		const m = mountEditor({
			source: '%%parrot party responsibly\n\n%% memo text\n',
			plugins: [memoPlugin, parrot]
		});
		await m.settle();
		expect([m.instance.getBlockKindAt([0]), m.instance.getBlockKindAt([1])]).toEqual([
			'parrot/parrot',
			'memo/memo'
		]);
	});
});
