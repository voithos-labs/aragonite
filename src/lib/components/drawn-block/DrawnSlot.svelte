<!--
  Where a `svelteBlock` component puts one of the editor's elements: the block's text or its
  children. The element stays the editor's; the slot only holds it, from the moment it renders.
-->
<script module lang="ts">
	import { createRawSnippet } from 'svelte';

	export const SLOT_CONTEXT = Symbol('drawn-slot');

	// A raw snippet's `setup` runs as the slot renders, not in an effect, so `mount` returns with the
	// element placed and the editor forces no flush on the host's update.
	const holder = createRawSnippet((element: () => HTMLElement) => ({
		render: () => '<div style="display: contents"></div>',
		setup(host) {
			host.append(element());
		}
	}));
</script>

<script lang="ts">
	import { getContext } from 'svelte';
	import type { DrawContext } from '../../schema/drawing';

	let { of }: { of: 'source' | 'children' } = $props();

	const ctx = getContext<(() => DrawContext) | undefined>(SLOT_CONTEXT);
	if (!ctx) throw new Error('<Slot> renders only inside a svelteBlock component');
	// Named, never indexed: the title row's element is on the context too, and moving it would take
	// the row out of the block list's windowing and focus walk.
	const element = $derived(
		of === 'source' || of === 'children'
			? ((ctx() as unknown as Partial<Record<typeof of, HTMLElement>>)[of] ?? null)
			: null
	);
</script>

{#key element}
	{#if element}{@render holder(element)}{/if}
{/key}
