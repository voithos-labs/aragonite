import { describe, it, expect, beforeEach } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import type { Document } from '#lib/core/nodes.js';
import { expectParseConverged } from '#lib/test/harness/parse-converged.js';
import { makeSearchReplace, scanCompiled } from '#lib/test/harness/search-replace.js';
import { useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { details } from '#packages/details/src/index.js';

// Miss-analysis (GH #40): the replace escape suites covered fences and cells, never a bodyWrite.

beforeEach(() => {
	useFixturePlugins([details]);
});

const scan = (doc: Document, query: string) => scanCompiled(doc, query, { caseSensitive: true });

describe('search/replace into a details body', () => {
	it('escapes a template that lands the close tag, keeping the container intact', async () => {
		const { deps, sr } = makeSearchReplace(
			'<details>\n<summary>T</summary>\n\nbody\n\n</details>\n'
		);

		await sr.replaceAll(scan(deps.doc, 'body'), '</details>');

		expect(serialize(deps.doc)).toBe(
			'<details>\n<summary>T</summary>\n\n&lt;/details>\n\n</details>\n'
		);
		expect(deps.doc.children.map((c) => c.kind)).toEqual(['details/details']);
		expectParseConverged(deps.doc);
	});

	// The summary's bytes are written into the opener line, where a stray tag corrupts the
	// container's own markers; the escape applies there too.
	it('escapes a template landing the close tag in the summary chrome', async () => {
		const { deps, sr } = makeSearchReplace(
			'<details>\n<summary>title</summary>\n\nbody\n\n</details>\n'
		);

		await sr.replaceAll(scan(deps.doc, 'title'), '</details>');

		expect(serialize(deps.doc)).toContain('<summary>&lt;/details></summary>');
		expect(deps.doc.children.map((c) => c.kind)).toEqual(['details/details']);
		expectParseConverged(deps.doc);
	});

	it('leaves the same template verbatim at the document root', async () => {
		const { deps, sr } = makeSearchReplace('body\n');

		await sr.replaceAll(scan(deps.doc, 'body'), '</details>');

		expect(serialize(deps.doc)).toBe('</details>\n');
		expectParseConverged(deps.doc);
	});
});
