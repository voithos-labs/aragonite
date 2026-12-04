// @vitest-environment jsdom
// Text typed between the twins of the auto-pair's own empty pair stays there on every route, even
// where a later run on the line makes a twin a hidden marker, as it does on a line with no later run.
// Miss-analysis: every auto-pair row typed on a line with no later run, so no twin was ever hidden
// and the edge rule never had a chance to move the letter out past it.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor,
	placeCaret
} from '#lib/test/harness/mount-editor.svelte.js';
import {
	INSERTION_ROUTES,
	TEXT_HOSTS,
	insertBy,
	pressHardwareKey
} from '#lib/test/harness/insertion-routes.js';

beforeAll(installLayoutStubs);
afterEach(destroyMountedEditors);

// The line, where the delimiter is typed, the delimiter, and the line after it and `q`.
const ROWS: [line: string, at: number, key: string, after: string][] = [
	['*a `b` **c***', 3, '*', '*a *q*`b` **c***'],
	['_a `b` __c___', 3, '_', '_a _q_`b` __c___'],
	['word one c* d', 5, '*', 'word *q*one c* d'],
	['word one c* d', 0, '*', '*q*word one c* d'],
	// No later run: the expected result the rows above match.
	['*a `b` c', 3, '*', '*a *q*`b` c']
];

describe.each(TEXT_HOSTS)('in $name, live', (host) => {
	describe.each(INSERTION_ROUTES)('the letter typed by %s', (route) => {
		it.each(ROWS)('%s, the key at %i', async (line, at, key, after) => {
			const editor = mountEditor({ source: host.source(line), presentationMode: 'live' });
			const el = host.el(editor);
			placeCaret(el, at);
			await insertBy('hardware key', el, key);

			await insertBy(route, host.el(editor), 'q');

			expect(host.line(editor.source())).toBe(after);
		});
	});
});

// Two other reads of where typed text lands: a pending mark's wrap, and a delimiter the auto-pair
// places itself. Each lands inside the pair, as on the line with no later run.
describe.each(TEXT_HOSTS)('in $name, live, a second key inside the pair', (host) => {
	it.each([
		['Mod+B, then q', { key: 'b', ctrlKey: true }, '*a *q*`b` **c***'],
		['_, then q', { key: '_' }, '*a *_q_*`b` **c***']
	])('%s', async (_name, second, after) => {
		const editor = mountEditor({ source: host.source('*a `b` **c***'), presentationMode: 'live' });
		placeCaret(host.el(editor), 3);
		await insertBy('hardware key', host.el(editor), '*');

		await pressHardwareKey(host.el(editor), second);
		await insertBy('hardware key', host.el(editor), 'q');

		expect(host.line(editor.source())).toBe(after);
	});
});
