<script>
	// Async mode: the layout awaits the host's promise in its markup, with no boundary.
	import { host } from '../../lib/host.svelte.js';
</script>

<p data-testid="layout-await">{await host.layout}</p>
