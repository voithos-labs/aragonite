<script lang="ts">
	// A definition's drawing: a rule down the left margin and its children. The editor draws the
	// `[^label]: ` marker in front of the first child, its `[^label]` a link back to the reference.
	import type { ContainerDrawContext } from '@voithos-labs/aragonite/plugin';
	import type { SvelteBlockProps } from '@voithos-labs/aragonite/svelte';
	import type { DefinitionData } from './footnotes-plugin';
	import { numbersOf } from './numbering';

	let { block, ctx, Slot }: SvelteBlockProps<DefinitionData, ContainerDrawContext> = $props();

	// What reading mode paints over the marker's `[^label]`: the number its references show, or the
	// label where nothing cites it, so a definition nested in another never shows its parent's.
	const shown = $derived(
		String(numbersOf(ctx.depends).get(block.data.label) ?? `[^${block.data.label}]`)
	);

	// A label may hold a quote, a backslash or a control character, so all but letters and digits
	// go into the CSS string as hex escapes.
	const cssString = (text: string) =>
		`"${text.replace(/[^\p{L}\p{N}]/gu, (c) => `\\${c.codePointAt(0)!.toString(16)} `)}"`;
</script>

<div
	class="footnote-def"
	data-footnote-label={block.data.label}
	style:--footnote-shown={cssString(shown)}
	style:--footnote-shown-width={shown.length + ': '.length}
>
	<Slot of="children" />
</div>

<style>
	/* Registered as a length so `1em` resolves at the marker's box, the size the painted number takes
	   once the link's own glyphs give way. */
	@property --footnote-marker-size {
		syntax: '<length>';
		inherits: true;
		initial-value: 0px;
	}

	/* A line down the left margin, not a card: the marker itself is drawn in front of the
	   first child. */
	.footnote-def {
		position: relative;
		margin: 0.4em 0;
		padding-left: 0.9em;
		border-left: 2px solid var(--color-border);
		font-size: 0.95em;
	}

	/* The marker span is built into the child block's DOM, outside this component's styles. */
	.footnote-def :global(.footnote-def-marker:hover) {
		text-decoration: underline;
	}

	/* Where a plain click follows the marker, a dotted underline tells it from the note's text
	   without relying on colour. */
	:global([data-plain-click-follows]) .footnote-def :global(.footnote-def-marker) {
		cursor: pointer;
		text-decoration: underline dotted;
	}

	/* Reading mode paints the number over the label, whose bytes stay for copy and offsets. The
	   editor writes the hanging indent inline from the bytes, so only `!important` narrows it. */
	:global(.editor[data-presentation='reading'])
		.footnote-def
		:global(.text-editable-block:has(> .md-marker .footnote-def-marker)) {
		--md-prefix-indent: calc(var(--footnote-shown-width) * 1ch) !important;
	}
	:global(.editor[data-presentation='reading'])
		.footnote-def
		:global(.md-marker-box:has(> .footnote-def-marker)) {
		--footnote-marker-size: 1em;
	}
	/* An inline-block takes its height from the painted number, so the link keeps a box to click and
	   to draw its focus ring around. */
	:global(.editor[data-presentation='reading']) .footnote-def :global(.footnote-def-marker) {
		display: inline-block;
		font-size: 0;
	}
	:global(.editor[data-presentation='reading'])
		.footnote-def
		:global(.footnote-def-marker::before) {
		content: var(--footnote-shown);
		font-size: var(--footnote-marker-size);
	}
</style>
