<script lang="ts">
	/** The drawn chip: the name between the braces. */
	import type { WidgetProps } from '#lib/plugin.js';

	let { data }: WidgetProps<{ name: string }> = $props();
</script>

<span class="harness-chip">{data.name}</span>

<style>
	.harness-chip {
		padding: 0 4px;
		border-radius: 4px;
		border: 1px solid currentColor;
	}
</style>
