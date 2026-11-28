<script lang="ts">
	/** The drawn tag: a chip holding its own `#name` bytes. The editor runs `follow` on the click. */
	import type { WidgetProps } from '#lib/plugin.js';

	let { data, source }: WidgetProps<{ name: string }> = $props();
</script>

<span class="body-tag" data-tag={data.name}>{source}</span>

<style>
	.body-tag {
		padding: 0.05em 0.45em;
		border-radius: 999px;
		background: var(--color-ui-faint);
		color: var(--color-accent);
		cursor: pointer;
	}
</style>
