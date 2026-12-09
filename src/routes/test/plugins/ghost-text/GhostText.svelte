<script lang="ts">
	import type { Paint } from '#lib/plugin.js';

	// The view contract passes the paint in; the ghost is fixed text, so the prop only gives the
	// component the type the contract expects.
	let { paint: _paint }: { paint: Paint } = $props();
</script>

<span class="ghost-text">keep writing…</span>

<style>
	.ghost-text {
		color: var(--color-text-muted);
		opacity: 0.6;
		font-style: italic;
		user-select: none;
		white-space: nowrap;
	}
</style>
