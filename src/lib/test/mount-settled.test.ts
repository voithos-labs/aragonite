// @vitest-environment jsdom
// `mountSettled` hands back an editor its mount has finished drawing. A table's add controls land
// a scheduler turn after the mount's flush, so they show whether it waited.
// Miss-analysis: every caller of `mountSettled` reads what the mount's flush already drew, so a
// `mountSettled` that skipped its settle stayed green.
import { afterEach, beforeAll, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	mountSettled
} from '#lib/test/harness/mount-editor.svelte.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

const TABLE = '| a | b |\n| - | - |\n| 1 | 2 |\n';
const addColumn = (target: HTMLElement) => target.querySelector('.table-add-column');

it('waits out what a mount draws after its flush', async () => {
	expect(addColumn(mountEditor({ source: TABLE }).target), 'drawn by the flush itself').toBeNull();
	expect(addColumn((await mountSettled({ source: TABLE })).target)).not.toBeNull();
});
