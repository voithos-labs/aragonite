<script>
	let { data } = $props();
	// A preload rendered in a fork runs the script without a navigation; the probe counts those.
	if (typeof window !== 'undefined')
		((window.__slowRenders ??= []), window.__slowRenders.push(data.n));
</script>

<p data-testid="slow">slow {data.n}</p>
