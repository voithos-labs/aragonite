<script>
	import { flushSync, untrack } from 'svelte';
	// Async mode: the page's value is a `$derived(await …)` on the host's held promise.
	import { Editor } from '@voithos-labs/aragonite/svelte';
	import { footnotes } from '@voithos-labs/aragonite-footnotes';
	import '@voithos-labs/aragonite/styles/editor-theme.css';
	import { SOURCE, attach, host } from '../../lib/host.svelte.js';
	import Links from '../../lib/Links.svelte';

	const pageValue = $derived(await host.page);
	/** @type {any} */
	let editor = $state();
	// An effect, not onMount: in async mode on Svelte 5.57 the page mounts before `bind:this` is set.
	$effect(() => (editor ? attach(editor) : undefined));
	// Host writes from its own effects: one into the editor, and a bare flush, which proves a dev
	// build would print `flush_sync_ignored` if the editor's own flush ever hit a blocked position.
	$effect(() => {
		const text = host.insert;
		if (text && editor) untrack(() => editor.insertMarkdown(text));
	});
	$effect(() => {
		if (host.control) flushSync();
	});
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
