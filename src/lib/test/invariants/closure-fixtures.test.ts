import { describe, expect, it } from 'vitest';
import { ALL_BLOCK_KINDS, type AnyBlockKind, type CstNode } from '#lib/core/nodes.js';
import {
	getBlockKindDescriptor,
	tryGetBlockKindDescriptor
} from '#lib/schema/block-kind-descriptor.js';
import { directives } from '#lib/components/blocks/directive/directives.js';
import { DIRECTIVE_CONTAINER, DIRECTIVE_LEAF } from '#lib/core/directive/kinds.js';
import { registerMermaidKind, MERMAID } from '#lib/test/harness/diagram-kind.js';
import { testView } from '#lib/test/harness/test-view.js';
import { useFixturePlugins, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import { details } from '#packages/details/src/index.js';
import { ADMONITION } from '#lib/test/harness/admonitions-grammar.js';
import { DETAILS } from '#lib/test/harness/details-grammar.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { latex } from '#packages/latex/src/index.js';
import { MATH_BLOCK } from '#lib/test/harness/latex-grammar.js';

// Every declared `sample` parses to a tree containing the kind that declared it
// (G1.24 rule c). Checked here rather than at registration, because a `parse` import there would
// close a schema → core/parser → schema cycle. It covers kinds that live in the library only.

function treeContainsKind(
	node: { kind: string; children?: readonly CstNode[] },
	kind: string
): boolean {
	if (node.kind === kind) return true;
	return (node.children ?? []).some((child) => treeContainsKind(child, kind));
}

function checkFixture(kind: string): void {
	const descriptor = tryGetBlockKindDescriptor(kind as AnyBlockKind);
	expect(descriptor, `${kind} is not registered`).toBeDefined();
	const fixture = descriptor!.samples?.[0];
	expect(fixture, `${kind} declares no sample`).toBeDefined();
	const doc = parse(fixture!);
	expect(
		treeContainsKind(doc, kind),
		`parse(${JSON.stringify(fixture)}) did not yield a "${kind}" node`
	).toBe(true);
}

describe('built-in conformance fixtures parse to their kind', () => {
	const withFixture = ALL_BLOCK_KINDS.filter(
		(kind) => getBlockKindDescriptor(kind).samples?.[0] !== undefined
	);

	it('is not vacuous: the parser-reachable built-ins carry fixtures', () => {
		expect(withFixture.length).toBeGreaterThan(8);
	});

	for (const kind of withFixture) {
		it(`${kind}`, () => checkFixture(kind));
	}

	it('leaves context-dependent and reserved kinds fixture-less', () => {
		expect(getBlockKindDescriptor('tableCell').samples?.[0]).toBeUndefined();
		expect(getBlockKindDescriptor('unrecognized').samples?.[0]).toBeUndefined();
	});
});

describe('directive + bundled-plugin conformance fixtures parse to their kind', () => {
	it('generic directive fallback (container + leaf)', () => {
		useFixturePlugins([directives]);
		checkFixture(DIRECTIVE_CONTAINER);
		checkFixture(DIRECTIVE_LEAF);
	});

	it('latex block', () => {
		useFixturePlugins([latex]);
		checkFixture(MATH_BLOCK);
	});

	it('mermaid', () => {
		registerMermaidKind(testView());
		checkFixture(MERMAID);
	});

	it('details/details', () => {
		useFixturePlugins([details]);
		checkFixture(DETAILS);
	});

	it('admonitions/admonition', () => {
		useFixturePlugins([directives]);
		useFixturePlugins([admonitions]);
		checkFixture(ADMONITION);
	});
});
