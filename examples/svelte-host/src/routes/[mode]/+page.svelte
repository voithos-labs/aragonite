<script>
	import { Editor } from '@voithos-labs/aragonite/svelte';
	import { footnotes } from '@voithos-labs/aragonite-footnotes';
	import '@voithos-labs/aragonite/styles/editor-theme.css';

	let { data } = $props();
	// Short, so both definitions sit in the rendered window and draw in the first flush.
	const source =
		'A claim[^1] and another[^two].\n\n[^1]: The first note.\n[^two]: The second note.\n';
</script>

<Editor {source} presentationMode={data.mode} plugins={[footnotes]} theme="light" />
