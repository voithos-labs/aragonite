<script lang="ts">
	// A plain-mode editable leaf that is one line, whose source stays mounted and focusable in
	// reading mode, unlike a render-primary leaf's.
	import { type NodeView } from '#lib/core/node-views.js';
	import { createSourceLeaf } from '#lib/components/blocks/editable/editable-leaf.js';

	let { node, index, myPath = [] }: { node: NodeView; index: number; myPath?: number[] } = $props();

	let sourceEl: HTMLDivElement | undefined = $state();

	const leaf = createSourceLeaf(
		{
			getNode: () => node,
			getIndex: () => index,
			getPath: () => myPath,
			getEl: () => sourceEl ?? null,
			mode: 'plain',
			singleLine: true
		},
		false
	);

	export const blockApi = leaf.blockApi;
</script>

<div bind:this={sourceEl} {...leaf.surfaceProps} class="plain-one-line-source"></div>
