<script>
	// Host state written before paint and again on mount, both in the page's first flush.
	import { onMount } from 'svelte';
	import LayoutAwait from '$pending/LayoutAwait.svelte';

	let { children } = $props();
	let stage = $state('server');
	let on = $state(false);
	$effect.pre(() => {
		stage = 'painting';
	});
	onMount(() => (stage = 'mounted'));
</script>

<header data-stage={stage}>
	{#if stage === 'mounted'}
		<button data-testid="toggle" onclick={() => (on = !on)}>{on ? 'on' : 'off'}</button>
	{/if}
</header>
<LayoutAwait />
{@render children()}
