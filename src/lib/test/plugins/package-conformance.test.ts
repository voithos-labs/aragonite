// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bundledPluginDirs } from '../invariants/lint/scan-source';
import { runSuite } from '../../../../bin/aragonite-plugin-check.mjs';

// Each bundled plugin passes its own published suite through the bin's reading of it,
// with no DOM, as a listing runs it: the first-party packages clear an outside author's bar.

// The suites are imported before the first row, whose five seconds would go on compiling the editor.
const suites = new Map<string, object>();
for (const dir of bundledPluginDirs()) {
	const module = await import(`../../../../packages/${dir}/src/conformance.ts`);
	suites.set(dir, (module as { default: object }).default);
}

describe('every bundled plugin passes its own published conformance suite', () => {
	it.each(bundledPluginDirs())('%s', async (dir) => {
		const outcome = await runSuite(suites.get(dir)!);
		expect(outcome.message).toBeNull();
		expect(outcome.result).toBe('pass');
		// A pass over no row checked nothing.
		expect(outcome.rows.filter((row) => row.status === 'passed')).not.toEqual([]);
	});

	it('enrolls every bundled plugin, the plugin values among them through check', () => {
		expect(suites.size).toBe(13);
		const values = [...suites].filter(([, suite]) => 'plugin' in suite).map(([dir]) => dir);
		expect(values).toEqual([
			'admonitions',
			'carousel',
			'details',
			'emoji',
			'footnotes',
			'highlight',
			'highlight-occurrences',
			'latex',
			'mermaid',
			'parrot',
			'slash-commands',
			'spellcheck',
			'toc'
		]);
	});
});
