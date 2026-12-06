<script lang="ts">
	// The box around a callout's blocks: the editor places them, title row first, at the slot.
	import type { ContainerDrawContext } from '#lib/plugin.js';
	import type { SvelteBlockProps } from '#lib/svelte.js';
	import type { CalloutData } from './callout-plugin';

	let { Slot }: SvelteBlockProps<CalloutData, ContainerDrawContext> = $props();
</script>

<div class="callout-block">
	<Slot of="children" />
</div>

<style>
	.callout-block {
		position: relative;
		border: 1px solid var(--color-ui-muted);
		border-radius: 6px;
		background: color-mix(in srgb, var(--color-ui-muted) 8%, transparent);
		padding: 8px 12px 8px 34px;
		margin: 6px 0;
	}
	.callout-block::before {
		content: 'ℹ';
		position: absolute;
		left: 10px;
		top: 8px;
		font-size: 14px;
		line-height: 1.4;
		color: var(--color-text-muted);
	}

	.callout-block :global([data-block-kind='directiveOpenerLine'] .directive-opener-line) {
		font-weight: 600;
		border-bottom: 1px solid var(--color-ui-muted);
		margin-bottom: 4px;
		padding-bottom: 4px;
	}
</style>
