<script lang="ts">
	// Two editors kept in step the way a collaborating host keeps them: each `edit` one hears is
	// written into the other with `applyChanges`, and the write that comes back is dropped by its
	// origin. `window.__test.peer` writes as a third person would, into either editor,
	// `window.__test.editor` hands a spec either editor's handle, and `source` loads both.
	import { Editor } from '#lib/svelte.js';
	import type { Change } from '#lib/core/change.js';
	import { trackParityDocument } from '../../parity-documents.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const NAMES = ['Alpha', 'Beta'];
	const SOURCE = $derived(
		'# Notes\n\n' +
			Array.from(
				{ length: data.paragraphs },
				(_, i) => `${NAMES[i] ?? `Line ${i}`} paragraph\n`
			).join('\n')
	);
	const RELAY = { relay: true };
	const PEER = { peer: true };

	type Handle = ReturnType<typeof Editor>;
	let a = $state<Handle>();
	let b = $state<Handle>();

	trackParityDocument(() => a);
	trackParityDocument(() => b);

	function relay(from: Handle, to: Handle): () => void {
		return from.on('edit', (e) => {
			if (e.origin !== RELAY) to.applyChanges(e.changes, { origin: RELAY });
		});
	}

	$effect(() => {
		if (!a || !b) return;
		const [one, two] = [a, b];
		const offs = [relay(one, two), relay(two, one)];
		const editors = { a: one, b: two };
		(window as unknown as { __test?: unknown }).__test = {
			peer: (at: 'a' | 'b', changes: Change[]) =>
				editors[at].applyChanges(changes, { origin: PEER }),
			text: (at: 'a' | 'b') => editors[at].doc.text,
			editor: (at: 'a' | 'b') => editors[at],
			source: (text: string) => [one, two].forEach((editor) => editor.load(text)),
			setMode: (at: 'a' | 'b', mode: 'reading' | 'live' | 'source') => editors[at].setMode(mode)
		};
		return () => offs.forEach((off) => off());
	});
</script>

<!-- The fixture for the `e2e-collab` specs: editor A above, editor B below. -->
<div class="collab-harness aragonite-editor-theme">
	<input data-testid="outside-input" aria-label="outside field" />
	<div data-testid="editor-a"><Editor bind:this={a} source={SOURCE} /></div>
	<div data-testid="editor-b"><Editor bind:this={b} source={SOURCE} /></div>
</div>

<style>
	.collab-harness {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		padding: 1rem;
		height: 100vh;
		box-sizing: border-box;
	}
	.collab-harness > div {
		flex: 1;
		min-height: 0;
		display: flex;
	}
	.collab-harness :global(.editor) {
		flex: 1;
		min-height: 0;
		border: 1px solid var(--color-border, #3d4047);
	}
</style>
