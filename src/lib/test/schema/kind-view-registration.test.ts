/**
 * A built-in's view, attached later from the component layer, survives the augments that follow.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { blockViewFor } from '#lib/schema/block-kind-descriptor.js';
import { registerBuiltInBlocks } from '#lib/components/built-in-blocks.js';
import { blockViewEntry } from '#lib/components/block-view-entry.js';
import CodeBlock from '#lib/components/blocks/code/CodeBlock.svelte';
import TableBlock from '#lib/components/blocks/table/TableBlock.svelte';

// The two kinds `registerBuiltInBlocks` augments after attaching the views.
describe('a built-in keeps its view through the augments that follow it', () => {
	beforeAll(registerBuiltInBlocks);

	it.each([
		['fencedCode', CodeBlock],
		['table', TableBlock]
	] as const)('%s still draws through its own component', (kind, component) => {
		const view = blockViewFor(kind);
		expect(view && blockViewEntry(view).component).toBe(component);
	});
});
