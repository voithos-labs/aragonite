// Two container cells shown failing: the local-index cell `check` runs over a maker's container,
// and the declarations cell the built-in sweep runs. The rows moved here from the setup-plugin kit.
// Miss-analysis (#576): no test pointed a strip cell at a fixture whose checked node was some other
// kind, and every fixture was spelled the way its rebuild writes it, so a respelling rebuild passed.
import { describe, expect, it } from 'vitest';
import type { CstNode, PluginBlockKind } from '#lib/core/nodes.js';
import type { ContainerDescriptorGroup } from '#lib/schema/block-kind-descriptor.js';
import { defaultCheckContext } from '#lib/testing/check-context.js';
import {
	CONTAINER_CONFORMANCE_CELLS,
	assertUntouchedLinesKept
} from '#lib/testing/container-conformance.js';
import { checkDeclarationSanity, type BuiltinContainerProfile } from './builtin-container-cells';
import { testContainer, testLeaf } from '#lib/test/harness/test-kinds.js';

const EXCUSED = 'the kind in this suite exists only to probe the cell it asserts';

/** A strip of `%` lines, one child each, written back by `rebuildRaw`. */
function percentStrip(
	name: string,
	rebuildRaw: NonNullable<ContainerDescriptorGroup['rebuildRaw']>,
	group: { lastLineChild?: () => number } = {}
) {
	const line = testLeaf(`${name}-line`);
	return testContainer(name, { contract: 'strip', rebuildRaw, ...group }, (strip) => ({
		samples: ['%a\n%b\n'],
		opener: {
			priority: 45,
			interruptsParagraph: false,
			tryOpen(ctx) {
				let end = ctx.index;
				while (end < ctx.end && ctx.lines[end].text.startsWith('%')) end++;
				if (end === ctx.index) return null;
				const lines = ctx.lines.slice(ctx.index, end);
				const children: CstNode[] = lines.map((l) => ({
					kind: line,
					leadingTrivia: '',
					raw: l.raw
				}));
				const raw = lines.map((l) => l.raw).join('');
				return {
					node: { kind: strip, leadingTrivia: ctx.leadingTrivia, raw, children },
					consumed: end - ctx.index
				};
			}
		}
	}));
}

const profileOver = (source: string, more: Partial<BuiltinContainerProfile> = {}) =>
	({
		deepNesting: { source, leafPath: [0, 0] },
		localIndex: { mode: 'exempt', reason: EXCUSED },
		ancestry: { mode: 'exempt', reason: EXCUSED },
		multiScope: { mode: 'exempt', reason: EXCUSED },
		focusBubble: { mode: 'exempt', reason: EXCUSED },
		terminatorCollision: { mode: 'exempt', reason: EXCUSED },
		...more
	}) satisfies BuiltinContainerProfile;

describe('the localIndex cell checks the kind it was given', () => {
	// The chain lands on the nested blockquote, which addresses correctly; the strip sits after it.
	it('fails a chain that lands on a built-in container instead of the kind', async () => {
		const strip = percentStrip('subject-strip', (node) => void (node.raw = 'corrupted\n'));
		const source = '> a\n>\n> > b\n> >\n> > c\n\n% x\n% y\n';
		const profile = profileOver(source, {
			deepNesting: { source, leafPath: [1, 0] },
			localIndexFixture: { source, containerChain: [0, 1], targetChild: 1 },
			localIndex: { mode: 'assert' }
		});
		const cell = CONTAINER_CONFORMANCE_CELLS.find((c) => c.cell === 'localIndex')!;
		await expect(
			(async () => cell.run({ context: defaultCheckContext, kind: strip, profile }))()
		).rejects.toThrow(/"blockquote" at \[0,1\], not the "subject-strip" under test/);
	});
});

describe('the declarations cell holds an edit to the lines it changed', () => {
	/** A strip that writes its children back, then respells `%a` once an edit has run. */
	const respelling = (
		name: string,
		respell: boolean,
		group?: { lastLineChild?: () => number }
	): PluginBlockKind =>
		percentStrip(
			name,
			(node, changed) => {
				node.raw = node.children!.map((child) => child.raw).join('');
				if (changed && respell) node.raw = node.raw.replace('%a\n', '% a\n');
			},
			group
		);

	it('fails a rebuild that respells a line above the edited child', () => {
		const kind = respelling('respelling-strip', true);
		expect(() =>
			checkDeclarationSanity(defaultCheckContext, kind, profileOver('%a\n%b\n'))
		).toThrow(/rewrote lines outside the child it was told changed/);
	});

	it('passes the same edit once the rebuild keeps those lines', () => {
		const kind = respelling('keeping-strip', false);
		const descriptor = defaultCheckContext.descriptor(kind);
		expect(() =>
			assertUntouchedLinesKept(defaultCheckContext, kind, descriptor, '%a\n%b\n')
		).not.toThrow();
	});

	// The last child holds the strip's last line, so a rebuild writes back the ending -1 gave up.
	it("fails a lastLineChild that answers -1 for a child's line", () => {
		const kind = respelling('own-line-strip', false, { lastLineChild: () => -1 });
		expect(() =>
			checkDeclarationSanity(defaultCheckContext, kind, profileOver('%a\n%b\n'))
		).toThrow(/answers that its own bytes hold its last line/);
	});

	// The strip declares no body wrap, yet its parse leaves a blank line against the end to the body.
	it('fails a body wrap declaration its parse disagrees with', () => {
		const kind = respelling('wrapless-strip', false);
		expect(() =>
			checkDeclarationSanity(defaultCheckContext, kind, profileOver('%a\n%b\n'))
		).toThrow(/bodyWrap\.beforeCloserLine agrees with what its parse does/);
	});
});
