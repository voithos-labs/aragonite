<script>
	// Default mode has no `{await}` expression, so the layout waits with an `{#await}` block.
	import { host } from '../../lib/host.svelte.js';
</script>

{#await host.layout}
	<p data-testid="layout-await" data-pending="">pending</p>
{:then value}
	<p data-testid="layout-await">{value}</p>
{/await}
