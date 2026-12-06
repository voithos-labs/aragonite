// Throwaway block kinds for suites that need one registered. Each stores a kind beside the
// built-ins in the shape the descriptor store accepts, so a suite spells out only the fields it is
// about. The test reset clears every one before the next test.

import type { PluginBlockKind, PluginInlineKind } from '#lib/core/nodes.js';
import {
	registerKindWithView,
	type BlockKindRegistration,
	type CaretBlockRegistration,
	type ContainerDescriptorGroup
} from '#lib/schema/block-kind-descriptor.js';
import { titleRowRegistration } from '#lib/schema/title-row-leaf.js';
import { testView } from '#lib/test/harness/test-view.js';
import type { BlockOpener } from '#lib/schema/block-openers.js';

/** A block kind's name, typed as one, for a suite that stores the kind itself. */
export const kindNamed = (name: string): PluginBlockKind => name as PluginBlockKind;

/** An inline kind's name, typed as one. */
export const inlineKindNamed = (name: string): PluginInlineKind => name as PluginInlineKind;

/** Fields that override the leaf's defaults, or a function building them from the kind, for an
 *  opener whose nodes name it. */
export type TestKindFields =
	Partial<BlockKindRegistration> | ((kind: PluginBlockKind) => Partial<BlockKindRegistration>);

/** An editable, not-mergeable leaf with no inline content and no gap stops. */
export function testLeaf(name: string, over: TestKindFields = {}): PluginBlockKind {
	const kind = kindNamed(name);
	registerKindWithView(kind, {
		gapEdges: 'none',
		mergeRole: 'not-mergeable',
		editable: true,
		supportsInline: false,
		view: testView(),
		...(typeof over === 'function' ? over(kind) : over)
	} as BlockKindRegistration);
	return kind;
}

// Distributes over the group's two shapes, so a title row still decides the unwrap role's type.
type ContractOptional<G> = G extends { contract: infer C }
	? Omit<G, 'contract'> & { contract?: C }
	: never;

/** A container kind, opaque unless `container` names another contract. */
export function testContainer(
	name: string,
	container: ContractOptional<ContainerDescriptorGroup>,
	over: ContainerFields | ((kind: PluginBlockKind) => ContainerFields) = {}
): PluginBlockKind {
	return testLeaf(name, (kind) => ({
		mergeRole: 'container',
		container: { contract: 'opaque', ...container },
		...(typeof over === 'function' ? over(kind) : over)
	}));
}

type ContainerFields = Partial<Extract<CaretBlockRegistration, { container: object }>> & {
	opener?: BlockOpener;
};

/** A container's title row kind, declared as a container type's `title` declares its row. */
export function testTitleRow(name: string): PluginBlockKind {
	const kind = kindNamed(name);
	registerKindWithView(kind, { view: testView(), ...titleRowRegistration() });
	return kind;
}

/** An opaque container whose child 0 is a title row, so production can build it. */
export function testChromeContainer(
	name: string,
	chromeName = `${name}-title`
): { container: PluginBlockKind; chrome: PluginBlockKind } {
	const chrome = testTitleRow(chromeName);
	const container = testContainer(name, { rebuildRaw: () => {}, reservedChrome: { kind: chrome } });
	return { container, chrome };
}
