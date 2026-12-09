// Miss-analysis: the opaque stale-raw check compared kind and children with the reparse, never
// metadata, so a rebuild that left a fence count behind its bytes passed every dev build.
import { describe, it, expect, beforeEach } from 'vitest';
import { getPluginMetadata, setPluginMetadata } from '#lib/core/nodes.js';
import { checkOpaqueStaleRaw } from '#lib/invariants/node-shape.js';
import { registerMermaidKind, type MermaidMetadata } from '#lib/test/harness/diagram-kind.js';
import { testView } from '#lib/test/harness/test-view.js';
import { writeContainerRaw } from '#lib/schema/container-writer.js';
import {
	useFixturePlugins,
	parseFixture as parse,
	fixtureGrammar
} from '#lib/test/harness/fixture-grammar.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { parseFixture } from '#lib/test/harness/fixture-grammar.js';

beforeEach(() => {
	useFixturePlugins([admonitions]);
	registerMermaidKind(testView());
});

describe('the opaque stale-raw check compares metadata with the reparse (#640)', () => {
	// A bare `rebuildRaw` is a rebuild outside every route that re-reads the bytes: the widened
	// fence leaves the opener line, which holds the colon count, behind.
	it.each([
		['a directive with no title', ':::spoiler\nhidden\n:::\n', 1],
		['a directive with a title', ':::note Heads up\nbody\n:::\n', 1]
	])('fires on %s whose bare rebuild lengthened the fence', (_label, source, bodyIndex) => {
		const node = parse(source).children[0];
		node.children![bodyIndex].raw = node.children![bodyIndex].raw + ':::\n';
		writeContainerRaw(node, fixtureGrammar);

		const violation = checkOpaqueStaleRaw(node, fixtureGrammar);
		expect(violation?.code).toBe('opaque-stale-raw');
		expect(violation?.message).toContain('stale relative to its children');
	});

	it('fires on a childless container whose metadata its bytes no longer produce', () => {
		const node = parse('```mermaid\ngraph TD\n```\n').children[0];
		setPluginMetadata<MermaidMetadata>(node, {
			...getPluginMetadata<MermaidMetadata>(node)!,
			fenceLength: 4
		});

		expect(checkOpaqueStaleRaw(node, fixtureGrammar)?.message).toContain(
			'mermaid.fenceLength: live 4 != reparsed 3'
		);
	});

	it('stays silent on a freshly parsed container', () => {
		const node = parse(':::spoiler\nhidden\n:::\n').children[0];
		expect(checkOpaqueStaleRaw(node, fixtureGrammar)).toBeNull();
	});
});

// The suite's rows read the plugins it lists; a list lost on the way would leave them green.
it('reads with the plugins it lists', () => {
	expect(parseFixture(':::note\nx\n:::\n').children[0].kind).toBe('admonitions/admonition');
});
