// A `:::` container's title row is its opener line, which the grammar builds, so the registration
// checks read the row it has, not the one it declares.
// Miss-analysis: the checks read only a declared `reservedChrome`, and no row registered a `:::`
// container through them once its row stopped being declared.
import { parseFixture as parse, useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { describe, it, expect } from 'vitest';
import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';
import {
	directives,
	COLON_LINES,
	DIRECTIVE_OPENER_LINE,
	getPluginMetadata,
	setPluginMetadata,
	type CstNode
} from '#lib/plugin.js';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';
import { registerKindWithView } from '#lib/schema/block-kind-descriptor.js';
import type { PluginBlockKind } from '#lib/core/nodes.js';
import { registerDirective, type ParsedDirective } from '#lib/core/directive/registry.js';
import type { ReservedChrome } from '#lib/schema/block-kind-descriptor.js';
import { isCollapsedContainer } from '#lib/schema/reserved-chrome.js';
import { flushPendingRegistrationChecks } from '#lib/schema/registration-checks.js';
import { testView } from '#lib/test/harness/test-view.js';
import { testTitleRow } from '#lib/test/harness/test-kinds.js';

function registerBox(
	name: string,
	over: { reservedChrome?: ReservedChrome } = {}
): PluginBlockKind {
	useFixturePlugins([directives]);
	const kind = declarePluginKind(name);
	registerDirective('container', name, {
		kind,
		fromDirective: (parsed: ParsedDirective): CstNode => {
			const node: CstNode = {
				kind,
				leadingTrivia: parsed.leadingTrivia,
				raw: parsed.raw,
				innerPrefix: parsed.body?.prefix ?? '',
				children: parsed.body?.children ?? [],
				innerSuffix: parsed.body?.suffix ?? ''
			};
			setPluginMetadata(node, {});
			return node;
		}
	});
	registerKindWithView(kind, {
		view: testView(),
		gapEdges: 'none',
		mergeRole: 'container',
		editable: true,
		supportsInline: false,
		container: {
			lines: COLON_LINES,
			...(over.reservedChrome ? { reservedChrome: over.reservedChrome } : {})
		}
	});
	return kind;
}

function violationsAt(tag: string): InvariantViolation[] {
	const found: InvariantViolation[] = [];
	flushPendingRegistrationChecks((at, check) => {
		const violation = check();
		if (at === tag && violation) found.push(violation);
	});
	return found;
}

describe('a `:::` container registers against the opener line it holds', () => {
	it('names no title row kind of its own', () => {
		const title = declarePluginKind('hearsay-title');
		testTitleRow(title);
		registerBox('hearsay', { reservedChrome: { kind: title } });
		expect(violationsAt('reserved-chrome-coherence')[0]?.detail).toMatchObject({
			kind: 'hearsay',
			chromeKind: 'hearsay-title'
		});
	});

	it('folds from a collapse check declared on its opener line', () => {
		useFixturePlugins([directives]);
		const kind = registerBox('gossip', {
			reservedChrome: {
				kind: DIRECTIVE_OPENER_LINE,
				isCollapsed: (node) => !getPluginMetadata<{ open?: boolean }>(node)?.open
			}
		});
		expect(violationsAt('reserved-chrome-coherence')).toEqual([]);
		const node = parse(':::gossip Heard it\n\nbody\n\n:::\n').children[0];
		expect(node.kind).toBe(kind);
		expect(isCollapsedContainer(node)).toBe(true);
	});
});
