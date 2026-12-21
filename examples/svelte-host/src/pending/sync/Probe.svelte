<script>
	// Default mode has no `await` in a derived, so the page's value settles from an effect instead.
	import { Editor } from '@voithos-labs/aragonite/svelte';
	import { footnotes } from '@voithos-labs/aragonite-footnotes';
	import '@voithos-labs/aragonite/styles/editor-theme.css';
	import { SOURCE, attach, host } from '../../lib/host.svelte.js';
	import Links from '../../lib/Links.svelte';

	let pageValue = $state('pending');
	$effect(() => {
		const promise = host.page;
		promise.then((value) => {
			if (host.page === promise) pageValue = value;
		});
	});
	/** @type {any} */
	let editor = $state();
	// An effect, not onMount: in async mode on Svelte 5.57 the page mounts before `bind:this` is set.
	$effect(() => (editor ? attach(editor) : undefined));
</script>

<p data-testid="page-await">{pageValue}</p>
{#if host.blocks > host.base}
	<p
		data-testid="grown"
		data-blocks={host.blocks}
		data-len={host.text.length}
		data-page={pageValue}
	>
		grown
	</p>
{/if}
<Links />
<Editor
	bind:this={editor}
	source={SOURCE}
	presentationMode="live"
	plugins={[footnotes]}
	theme="light"
/>
