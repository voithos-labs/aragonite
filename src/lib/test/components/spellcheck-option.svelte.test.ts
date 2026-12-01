// @vitest-environment jsdom
// Miss-analysis: no row passed the `spellcheck` option anything but a boolean, so `{ spellcheck }`
// shorthand in a plain-JS host, which hands over the plugin, turned the browser's checker on unseen.
import { afterEach, beforeAll, expect, it } from 'vitest';
import { spellcheck } from '#packages/spellcheck/src/index.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { takeDevWarnsOf } from '../support/warn-gate';

beforeAll(() => installLayoutStubs());
afterEach(destroyMountedEditors);

it('warns once when the spellcheck option is handed the spellcheck plugin', async () => {
	const m = mountEditor({ source: 'a\n', spellcheck: spellcheck as unknown as boolean });
	await m.settle();
	m.props.source = 'b\n';
	await m.settle();
	expect(takeDevWarnsOf('spellcheck-option')).toHaveLength(1);
});

it.each([true, false, undefined])('stays silent for %s', async (value) => {
	const m = mountEditor({ source: 'a\n', spellcheck: value });
	await m.settle();
	expect(takeDevWarnsOf('spellcheck-option')).toEqual([]);
});
