import { describe, it, expect, beforeEach } from 'vitest';
import { registerMermaidKind } from '#lib/test/harness/diagram-kind.js';
import {
	getAllRegisteredKinds,
	getBlockKindDescriptor,
	hasOwnOpener
} from '#lib/schema/block-kind-descriptor.js';
import { lineOpensAs } from '#lib/schema/container-raw.js';
import { calloutPlugin } from '../../../routes/test/plugins/callout/callout-plugin';
import type { AnyBlockKind, CstNode } from '#lib/core/nodes.js';
import { testView } from '#lib/test/harness/test-view.js';
import {
	useFixturePlugins,
	parseFixture as parse,
	fixtureGrammar
} from '#lib/test/harness/fixture-grammar.js';
import { details } from '#packages/details/src/index.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { latex } from '#packages/latex/src/index.js';

// The container kind check skips a reparse when the rewritten opener line, read alone,
// still opens as the kind the node already is. That partition over every registered
// container is what makes the check sound, and nothing else checks it: a new opener that
// needs a later line to decide must land in the conservative half here, loudly.

/**
 * Kinds whose opener declines a one-line trial parse, so every edit to their opener line pays the
 * full container parse: a cost, not a correctness problem.
 */
// A `:::` type opens through the generic directive container, so `directiveContainer` stands for
// every colon type here.
const CONSERVATIVE = new Set(['directiveContainer', 'details/details']);

beforeEach(() => {
	useFixturePlugins([admonitions, details, footnotes, latex]);
	registerMermaidKind(testView());
	useFixturePlugins([calloutPlugin]);
});

/** The first node of `kind` anywhere in the fixture's tree. */
function findKind(nodes: readonly CstNode[], kind: AnyBlockKind): CstNode | null {
	for (const node of nodes) {
		if (node.kind === kind) return node;
		const hit = findKind(node.children ?? [], kind);
		if (hit) return hit;
	}
	return null;
}

function firstLine(raw: string): string {
	const nl = raw.indexOf('\n');
	return nl < 0 ? raw : raw.slice(0, nl);
}

/** Every container kind the check can reach, with its fixture's own first line. */
function eligibleContainers(): { kind: AnyBlockKind; node: CstNode }[] {
	const out: { kind: AnyBlockKind; node: CstNode }[] = [];
	for (const kind of getAllRegisteredKinds()) {
		const descriptor = getBlockKindDescriptor(kind);
		if (!descriptor.isContainer || !hasOwnOpener(kind)) continue;
		if (!descriptor.samples?.[0]) continue;
		const node = findKind(parse(descriptor.samples?.[0]).children, kind);
		if (node) out.push({ kind, node });
	}
	return out;
}

describe('opener verdict agreement across registered container kinds', () => {
	it('found the container kinds to partition', () => {
		expect(eligibleContainers().length).toBeGreaterThan(4);
	});

	// Miss-analysis: the set kept two colon types the partition never reaches, and nothing said so.
	it('names only containers the partition reaches', () => {
		const reached = new Set(eligibleContainers().map(({ kind }) => kind));
		expect([...CONSERVATIVE].filter((kind) => !reached.has(kind as AnyBlockKind))).toEqual([]);
	});

	it('every container either identifies itself from line 1 or is declared conservative', () => {
		const misfiled = eligibleContainers()
			.map(({ kind, node }) => ({
				kind,
				verdict: lineOpensAs(firstLine(node.raw), fixtureGrammar),
				conservative: CONSERVATIVE.has(kind)
			}))
			.filter(({ kind, verdict, conservative }) => (verdict === kind) === conservative);

		expect(misfiled).toEqual([]);
	});

	// The half that matters: a regression here is a keystroke cost on the container-size axis.
	it.each(['blockquote', 'list', 'admonitions/alert', 'footnotes/definition'])(
		'%s identifies itself from its opener line',
		(kind) => {
			const found = eligibleContainers().find((c) => c.kind === kind);
			expect(found).toBeDefined();
			expect(lineOpensAs(firstLine(found!.node.raw), fixtureGrammar)).toBe(kind);
		}
	);
});
