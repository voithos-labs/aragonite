<script lang="ts">
	import { Editor } from '#lib/svelte.js';
	import { page } from '$app/state';
	import { trackParityDocument } from '../../parity-documents.svelte';
	import { versionsPlugin } from '../plugins/versions/versions-plugin';

	const versions = page.url.searchParams.has('versions');
	const shared = versions ? { plugins: [versionsPlugin], presentationMode: 'live' as const } : {};
	const alpha = versions
		? 'The <alt>big</alt><!--1 / quiet / silent --> dog.'
		: '# One\n\nAlpha paragraph';

	// Ready once both are bound: their mount effects have run, the document's keydown listeners
	// included, so no shortcut arrives before an editor is listening.
	let left = $state<ReturnType<typeof Editor>>();
	let right = $state<ReturnType<typeof Editor>>();

	trackParityDocument(() => left);
	trackParityDocument(() => right);

	$effect(() => {
		if (left && right) (window as unknown as { __editorsReady?: boolean }).__editorsReady = true;
		// Whether each editor records what a write changed, which a held drag or paste makes it do.
		(window as unknown as { __recordsWrites?: () => boolean[] }).__recordsWrites = () =>
			[left, right].map((editor) => !!editor?.__test.recordsWrites());
	});
</script>

<!-- The fixture for keybinding-multi-editor.spec.ts; the outside input is a focus target
     belonging to neither editor. -->
<div class="multi-harness aragonite-editor-theme">
	<input data-testid="outside-input" aria-label="outside field" />
	<!-- The left editor's picture import waits for `__releaseImport`, so a spec can act meanwhile. -->
	<Editor
		bind:this={left}
		source={`${alpha}\n`}
		{...shared}
		onPasteImage={() =>
			new Promise<string>((resolve) => {
				(window as unknown as { __releaseImport?: () => void }).__releaseImport = () =>
					resolve('![[held.png]]');
			})}
	/>
	<Editor bind:this={right} source={'# Two\n\nBeta paragraph\n'} {...shared} />
</div>

<style>
	.multi-harness {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		padding: 1rem;
		height: 100vh;
		box-sizing: border-box;
	}
	.multi-harness :global(.editor) {
		flex: 1;
		min-height: 0;
		border: 1px solid var(--color-border, #3d4047);
	}
</style>
