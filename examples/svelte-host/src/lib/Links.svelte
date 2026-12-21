<script>
	// One link per key, since SvelteKit preloads a URL once; each route's load waits before answering.
	const links = Array.from({ length: 24 }, (_, i) => i + 1);
</script>

<nav>
	{#each links as n (n)}
		<a href="/slow/{n}" data-sveltekit-preload-data="hover" data-testid="preload-{n}">{n}</a>
		{' '}
	{/each}
</nav>
