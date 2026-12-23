<script module lang="ts">
	// Two editors kept in step the way a collaborating host keeps them: each `edit` one hears is
	// written into the other with `applyChanges`, and the write that comes back is dropped by its
	// origin. `window.__test.peer` writes as a third person would, into either editor,
	// `window.__test.editor` hands a spec either editor's handle, and `source` loads both.
	// `?math=on` gives both the math blocks. `?people=on` puts two people side by side, each seeing the other through `presence-plugin.ts`.

	import { untrack } from 'svelte';

	const HIKE = `# Saturday hike

Meet at the north car park at eight. The forecast says cloud until ten, then sun.

## What to bring

- Two litres of water each
- Lunch, and something to share at the top
- A layer for the ridge, it gets windy up there

## The route

1. Up through the beech wood to the old wall
2. Along the ridge, with the lake on the left
3. Down by the stream and back to the cars

> If it's raining at nine, we go to the café instead.
`;
</script>

<script lang="ts">
	import { Editor } from '#lib/svelte.js';
	import { latex } from '@voithos-labs/aragonite-latex';
	import type { Change } from '#lib/core/change.js';
	import { trackParityDocument } from '../../parity-documents.svelte';
	import { presence, type Presence } from './presence-plugin';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const NAMES = ['Alpha', 'Beta'];
	const SOURCE = $derived(
		data.people
			? HIKE
			: '# Notes\n\n' +
					Array.from(
						{ length: data.paragraphs },
						(_, i) => `${NAMES[i] ?? `Line ${i}`} paragraph\n`
					).join('\n')
	);
	// svelte-ignore state_referenced_locally
	const plugins = data.math ? [latex({})] : [];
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

	/* ---- The people ---- */

	const INES = { id: 'ines', name: 'Ines', color: 'var(--person-ines)' };
	const THEO = { id: 'theo', name: 'Theo', color: 'var(--person-theo)' };
	const seenByInes = presence();
	const seenByTheo = presence();
	// svelte-ignore state_referenced_locally
	let theme = $state(data.theme);

	/** Tells `to` where `who` is in `from`, once each write they made has gone out ahead of it: a
	 *  selection can be heard before its own write's `edit`. A blur leaves them where they were. */
	function sendPlace(from: Handle, to: Presence, who: typeof INES): () => void {
		let sent = from.doc;
		const say = (writing: boolean) => {
			const at = from.selection;
			if (at) to.show({ ...who, anchor: at.anchor, head: at.head }, writing);
		};
		const offs = [
			from.on('edit', ({ origin }) => {
				sent = from.doc;
				say(origin !== RELAY);
			}),
			from.on('selection', () => from.doc === sent && say(false)),
			from.on('load', () => (sent = from.doc))
		];
		return () => offs.forEach((off) => off());
	}

	/** Both start with the other already in the document, named for a moment, as when you open one
	 *  somebody is in; Theo has a few words selected. */
	function openTogether(): void {
		const inesAt = SOURCE.indexOf('sun.') + 'sun.'.length;
		const theoFrom = SOURCE.indexOf('something to share');
		const theoTo = theoFrom + 'something to share'.length;
		seenByTheo.show({ ...INES, anchor: inesAt, head: inesAt }, true);
		seenByInes.show({ ...THEO, anchor: theoFrom, head: theoTo }, true);
	}

	// Untracked past the two handles: an editor's `doc` is reactive, so reading it here would wire the
	// page again, and send both people back to where they started, on every key.
	$effect(() => {
		if (!a || !b) return;
		const [one, two] = [a, b];
		return untrack(() => wire(one, two));
	});

	function wire(one: Handle, two: Handle): () => void {
		const offs = [relay(one, two), relay(two, one)];
		if (data.people) {
			offs.push(sendPlace(one, seenByTheo, INES), sendPlace(two, seenByInes, THEO));
			openTogether();
		}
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
	}
</script>

{#if data.people}
	<!-- Two people in one document, side by side: the page to try by hand. -->
	<div class="people aragonite-editor-theme" data-editor-theme={theme}>
		<header>
			<h1>Two people, one document</h1>
			<p>Type or select on one side and watch the other.</p>
			<button type="button" onclick={() => (theme = theme === 'dark' ? 'light' : 'dark')}>
				{theme === 'dark' ? 'Light' : 'Dark'}
			</button>
		</header>
		<div class="desks">
			<section data-testid="editor-a" style="--person: var(--person-ines)">
				<h2>Ines</h2>
				<Editor
					bind:this={a}
					source={SOURCE}
					presentationMode="live"
					{theme}
					plugins={[seenByInes.plugin]}
				/>
			</section>
			<section data-testid="editor-b" style="--person: var(--person-theo)">
				<h2>Theo</h2>
				<Editor
					bind:this={b}
					source={SOURCE}
					presentationMode="live"
					{theme}
					plugins={[seenByTheo.plugin]}
				/>
			</section>
		</div>
	</div>
{:else}
	<!-- The fixture for the `e2e-collab` specs: editor A above, editor B below. -->
	<div class="collab-harness aragonite-editor-theme">
		<input data-testid="outside-input" aria-label="outside field" />
		<div data-testid="editor-a"><Editor bind:this={a} source={SOURCE} {plugins} /></div>
		<div data-testid="editor-b"><Editor bind:this={b} source={SOURCE} {plugins} /></div>
	</div>
{/if}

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

	/* ---- Two people ---- */

	.people {
		--person-ines: #b79cff;
		--person-theo: #f2a65a;
		--presence-ink: #17171c;
		--font-ui: Inter, system-ui, sans-serif;
		--font-editor: Inter, system-ui, sans-serif;
		--font-code: 'JetBrains Mono', ui-monospace, monospace;
		--color-bg: #1f2025;
		--desk: #26272d;
		display: flex;
		flex-direction: column;
		gap: 1rem;
		height: 100vh;
		padding: 1rem 1.25rem 1.25rem;
		box-sizing: border-box;
		background: var(--color-bg);
		color: var(--color-text-primary);
		font-family: var(--font-ui);
	}
	.people[data-editor-theme='light'] {
		--person-ines: #6d3fd9;
		--person-theo: #a84f0a;
		--presence-ink: #fff;
		--color-bg: #eceae5;
		--desk: #fff;
	}
	header {
		display: flex;
		align-items: baseline;
		gap: 0.75rem;
	}
	header h1 {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
	}
	header p {
		margin: 0;
		font-size: 0.875rem;
		color: var(--color-text-secondary);
	}
	header button {
		margin-left: auto;
		padding: 0.25rem 0.75rem;
		border: 1px solid var(--color-border);
		border-radius: 6px;
		background: none;
		color: inherit;
		font: 500 0.8125rem/1.25rem var(--font-ui);
		cursor: pointer;
	}
	.desks {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 1rem;
	}
	section {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		border: 1px solid var(--color-border);
		border-radius: 10px;
		background: var(--desk);
		overflow: hidden;
	}
	section h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		padding: 0.625rem 1.5rem;
		border-bottom: 1px solid var(--color-border);
		font-size: 0.8125rem;
		font-weight: 500;
	}
	section h2::before {
		content: '';
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: var(--person);
	}
	section :global(.editor) {
		flex: 1;
		min-height: 0;
	}
	@media (max-width: 760px) {
		.desks {
			grid-template-columns: 1fr;
			grid-template-rows: 1fr 1fr;
		}
	}
</style>
