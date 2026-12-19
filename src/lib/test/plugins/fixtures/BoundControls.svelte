<!-- A drawing whose control reads an element it binds: `check` runs a command reading `open` against it. -->
<script lang="ts">
	import {
		useDrawn,
		type SvelteBlockProps
	} from '#lib/components/drawn-block/svelte-block.svelte.js';
	import type { BoxDrawContext } from '#lib/schema/drawing.js';

	let { block }: SvelteBlockProps<never, BoxDrawContext> = $props();
	let box: HTMLElement | undefined = $state();
	useDrawn(() => ({ controls: { open: () => box!.toggleAttribute('data-open') } }));
</script>

<div class="bound-controls" bind:this={box}>{block.body}</div>
