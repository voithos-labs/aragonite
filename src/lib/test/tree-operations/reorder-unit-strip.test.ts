import { describe, it, expect, beforeEach } from 'vitest';
import { resolveReorderUnit } from '#lib/tree-operations/reorder-unit.js';
import { useFixturePlugins, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';

// A strip plugin container reorders its body children among themselves, so the resolver lands on
// the container rather than walking past it to the document position. Membership is the
// descriptor's `reorderChildren` capability, not a kind name.

beforeEach(() => {
	useFixturePlugins([admonitions, footnotes]);
});

describe('resolveReorderUnit: strip plugin containers reorder within', () => {
	it('a githubAlert body child resolves to the alert, not the document', () => {
		const doc = parse('> [!NOTE]\n> a\n>\n> b\n');
		expect(doc.children[0].kind).toBe('admonitions/alert');
		// Walking past the alert would return { parentPath: [], index: 0 }.
		expect(resolveReorderUnit(doc, [0, 1])).toMatchObject({ parentPath: [0], index: 1 });
	});

	it('a footnote-def body child resolves to the definition, not the document', () => {
		const doc = parse('[^a]: first\n\n    second\n');
		expect(doc.children[0].kind).toBe('footnotes/definition');
		expect(doc.children[0].children?.length).toBe(2);
		expect(resolveReorderUnit(doc, [0, 1])).toMatchObject({ parentPath: [0], index: 1 });
	});
});
