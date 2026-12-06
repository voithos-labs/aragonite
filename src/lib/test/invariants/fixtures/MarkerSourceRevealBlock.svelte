<script lang="ts">
	// A render-primary leaf whose revealed source paints its bytes as markers: the single-text-node
	// sync leaves it alone, since the textContent already matches, so the reveal path puts a caret
	// where the mode paints nothing.
	import { type NodeView } from '#lib/core/node-views.js';
	import { createSourceLeaf } from '#lib/components/blocks/editable/editable-leaf.js';

	let { node, index, myPath = [] }: { node: NodeView; index: number; myPath?: number[] } = $props();

	let sourceEl: HTMLDivElement | undefined = $state();
	let revealed = $state(false);

	const leaf = createSourceLeaf(
		{
			getNode: () => node,
			getIndex: () => index,
			getPath: () => myPath,
			getEl: () => sourceEl ?? null,
			mode: 'render-primary',
			isRevealed: () => revealed,
			setRevealed: (next) => {
				revealed = next;
			}
		},
		false
	);

	export const blockApi = leaf.blockApi;
</script>

{#if revealed}
	<div bind:this={sourceEl} {...leaf.surfaceProps} class="marker-source-block">
		<span class="md-marker">{leaf.sourceText}</span>
	</div>
{:else}
	<div
		class="marker-rendered-block"
		role="button"
		tabindex="-1"
		aria-label="Marker source (click to edit)"
		{...leaf.renderProps}
	>
		rendered
	</div>
{/if}
