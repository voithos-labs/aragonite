import { MATH_BLOCK } from '#lib/test/harness/latex-grammar.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { serialize } from '#lib/core/serializer.js';
import { updateNodeContent } from '#lib/tree-operations/content-write.js';
import { registerMermaidKind, MERMAID } from '#lib/test/harness/diagram-kind.js';
import { describeConvergence } from '#lib/test/harness/parse-converged.js';
import { createSharingState } from '#lib/tree-operations/sharing.js';
import { testView } from '#lib/test/harness/test-view.js';
import {
	useFixturePlugins,
	parseFixture as parse,
	fixtureGrammar
} from '#lib/test/harness/fixture-grammar.js';
import { latex } from '#packages/latex/src/index.js';

// A fence a plugin opener takes needs the same terminator the built-in one does. Both bundled
// fence kinds are here because they read an unterminated fence oppositely (mermaid takes it,
// mathFence leaves it to `fencedCode`), and the swallowed document is the same either way.
// Miss-analysis: the kind-change tests drew prose demotions only, never a fence opener (GH #180).

describe('a typed plugin fence closes over an empty body (GH #180)', () => {
	beforeEach(() => {
		registerMermaidKind(testView());
		useFixturePlugins([latex]);
	});

	it('```mermaid leaves one diagram and the neighbours standing', () => {
		const doc = parse('x\n\nalpha beta\n\ngamma delta\n');

		updateNodeContent(doc, 0, '```mermaid\n', fixtureGrammar, createSharingState());

		expect(doc.children.map((c) => [c.kind, c.raw])).toEqual([
			[MERMAID, '```mermaid\n```\n'],
			['paragraph', 'alpha beta\n'],
			['paragraph', 'gamma delta\n']
		]);
		expect(serialize(doc)).toBe('```mermaid\n```\n\nalpha beta\n\ngamma delta\n');
		expect(describeConvergence(doc)).toBeNull();
	});

	it('```mermaid holds against a tight follower', () => {
		const doc = parse('# h\ntail\n');

		updateNodeContent(doc, 0, '```mermaid\n', fixtureGrammar, createSharingState());

		expect(doc.children.map((c) => [c.kind, c.raw])).toEqual([
			[MERMAID, '```mermaid\n```\n'],
			['paragraph', 'tail\n']
		]);
		expect(describeConvergence(doc)).toBeNull();
	});

	// The terminator is what makes the plugin's own opener take the bytes at all: unterminated,
	// they fall through to `fencedCode` and eat the document.
	it('```math becomes a math fence rather than swallowing the rest', () => {
		const doc = parse('x\n\nalpha beta\n\ngamma delta\n');

		updateNodeContent(doc, 0, '```math\n', fixtureGrammar, createSharingState());

		expect(doc.children.map((c) => [c.kind, c.raw])).toEqual([
			[MATH_BLOCK, '```math\n```\n'],
			['paragraph', 'alpha beta\n'],
			['paragraph', 'gamma delta\n']
		]);
		expect(describeConvergence(doc)).toBeNull();
	});

	it('```math holds against a tight follower', () => {
		const doc = parse('# h\ntail\n');

		updateNodeContent(doc, 0, '```math\n', fixtureGrammar, createSharingState());

		expect(doc.children.map((c) => [c.kind, c.raw])).toEqual([
			[MATH_BLOCK, '```math\n```\n'],
			['paragraph', 'tail\n']
		]);
		expect(describeConvergence(doc)).toBeNull();
	});
});
