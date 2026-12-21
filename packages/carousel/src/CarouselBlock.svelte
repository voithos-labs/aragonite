<!--
  A carousel's drawing: the title line with its dots, the strip of slides in a 3:2 frame, the arrows
  over it and the shown picture's alt as the caption. The strip is the editor's own child list, laid
  out sideways and scrolled, so a caret, a find or an undo that lands in a hidden slide scrolls it
  into view and the shown slide is always read back from the scroll.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { ContainerDrawContext, Selection } from '@voithos-labs/aragonite/plugin';
	import { trimWhitespace } from '@voithos-labs/aragonite/plugin/grammar';
	import type { SvelteBlockProps } from '@voithos-labs/aragonite/svelte';
	import type { CarouselData } from './carousel-plugin';
	import { isEmpty, isPicture, slideAt, slideHolding, stepTarget } from './strip';

	let { block, ctx, Slot }: SvelteBlockProps<CarouselData, ContainerDrawContext> = $props();

	// Past this many slides the dots give way to a counter, which a phone's title line can hold.
	const MOST_DOTS = 10;
	const STEP_MS = 180;

	let shown = $state(0);
	let caretSlide = $state<number | null>(null);
	let stepping = $state(false);
	let steps = 0;

	const slides = $derived(block.children);
	const count = $derived(slides.length);
	const empty = $derived(isEmpty(block));
	const layout = $derived(ctx.mode.markers === 'shown' ? 'source' : empty ? 'empty' : 'strip');
	const stacked = $derived(layout !== 'strip');
	const at = $derived(Math.min(shown, Math.max(count - 1, 0)));
	const current = $derived(slides[at]);
	const alt = $derived(current && isPicture(current) ? trimWhitespace(current.textContent) : '');
	// A caret beside a slide's lone picture holds that picture selected.
	const pictureSelected = $derived(caretSlide !== null && isPicture(slides[caretSlide]));
	const name = $derived(
		trimWhitespace(block.title?.text ?? '') ||
			(empty ? 'No pictures' : count === 1 ? '1 picture' : `${count} pictures`)
	);

	/** The editor's child list, which the strip scrolls; its first child is the title row. */
	const strip = () =>
		ctx.children.querySelector<HTMLElement>(':scope > .block-list') ?? ctx.children;
	const slideElements = (list: HTMLElement) =>
		[...list.children]
			.filter((el) => el.classList.contains('block-host'))
			.slice(1) as HTMLElement[];
	const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

	/** Scrolls slide `index` into the frame, over 180 ms unless `still` or motion is reduced. */
	function show(index: number, still = false) {
		const list = strip();
		const start = list.scrollLeft;
		const left = index * list.clientWidth;
		const mine = ++steps;
		shown = index;
		if (stacked) return;
		if (still || reducedMotion() || Math.abs(start - left) < 1) {
			stepping = false;
			list.scrollLeft = left;
			return;
		}
		// Snapping is off while the strip moves, or it would pull the strip to the nearest slide.
		stepping = true;
		const began = performance.now();
		const frame = (now: number) => {
			if (mine !== steps) return;
			const t = Math.min((now - began) / STEP_MS, 1);
			list.scrollLeft = start + (left - start) * (1 - (1 - t) ** 3);
			if (t < 1) requestAnimationFrame(frame);
			else stepping = false;
		};
		requestAnimationFrame(frame);
	}

	/** Steps by `by`, and takes a caret in the carousel along to the slide now shown. */
	function step(by: number) {
		const target = stepTarget(at, by, count);
		show(target);
		if (caretSlide !== null && caretSlide !== target) void ctx.editor.select(slides[target].from);
	}

	function follow(selection: Selection | null) {
		const inside = !!selection && selection.head >= block.from && selection.head <= block.to;
		const index = inside ? slideHolding(slides, selection!.head) : -1;
		caretSlide = index >= 0 ? index : null;
		if (index >= 0) show(index);
	}

	// Reading mode has no caret: a plain arrow moves focus from block to block, so focus is followed.
	function followFocus(event: FocusEvent) {
		if (ctx.mode.editable) return;
		const list = strip();
		const host = (event.target as Element).closest('.block-host');
		const index =
			host?.parentElement === list ? slideElements(list).indexOf(host as HTMLElement) : -1;
		if (index >= 0 && index !== at) show(index);
	}

	function readScroll() {
		if (stacked) return;
		const list = strip();
		shown = slideAt(list.scrollLeft, list.clientWidth, count);
	}

	onMount(() => {
		const list = strip();
		list.addEventListener('scroll', readScroll);
		const off = ctx.editor.on('selection', ({ selection }) => follow(selection));
		return () => {
			list.removeEventListener('scroll', readScroll);
			off();
		};
	});

	// Back from source mode or the empty state the strip lays out again, so the shown slide is put back.
	$effect(() => {
		if (!stacked) untrack(() => show(at, true));
	});
</script>

<div
	class="carousel"
	class:picture-selected={pictureSelected}
	class:stepping
	data-layout={layout}
	style:--carousel-dots={count > MOST_DOTS ? 4 : count > 1 ? count : 0}
	role="group"
	aria-roledescription="carousel"
	aria-label={name}
	onfocusin={followFocus}
>
	{#if !stacked}
		<div class="carousel-dots" contenteditable="false" aria-hidden="true">
			{#if count > MOST_DOTS}
				<span class="carousel-count">{at + 1} / {count}</span>
			{:else if count > 1}
				{#each slides as _, i (i)}
					<button
						type="button"
						tabindex="-1"
						class="carousel-dot"
						aria-label={`Picture ${i + 1}`}
						aria-current={i === at}
						onmousedown={(e) => e.preventDefault()}
						onclick={() => step(i - at)}
					></button>
				{/each}
			{/if}
		</div>
	{/if}
	<Slot of="children" />
	{#if layout === 'empty' && count === 0}
		<p class="carousel-empty" contenteditable="false"></p>
	{:else if layout === 'strip'}
		{#if count > 1}
			<div class="carousel-frame">
				<button
					type="button"
					class="carousel-arrow previous"
					contenteditable="false"
					aria-label="Previous picture"
					aria-disabled={at === 0}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => step(-1)}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
				</button>
				<button
					type="button"
					class="carousel-arrow next"
					contenteditable="false"
					aria-label="Next picture"
					aria-disabled={at === count - 1}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => step(1)}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
				</button>
			</div>
		{/if}
		<p
			class="carousel-caption"
			contenteditable="false"
			aria-live={ctx.mode.editable ? 'off' : 'polite'}
		>
			<span class="carousel-said">Picture {at + 1} of {count}{alt ? ',' : ''}</span>
			{#if alt}
				{alt}
			{:else if caretSlide === at && current && isPicture(current)}
				<span class="carousel-hint" aria-hidden="true">Add alt text</span>
			{/if}
		</p>
	{/if}
</div>

<style>
	.carousel {
		position: relative;
		margin: 0.8em 0;
	}

	/* The strip: the title row on the first line, held still, and one slide at a time under it. */
	.carousel[data-layout='strip'] :global(.block-list.block-list) {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: 100%;
		grid-template-rows: auto auto;
		overflow-x: auto;
		overflow-y: hidden;
		scroll-snap-type: x mandatory;
		scrollbar-width: none;
	}
	.carousel.stepping :global(.block-list.block-list) {
		scroll-snap-type: none;
	}
	.carousel[data-layout='strip'] :global(.block-list > .block-host:first-child) {
		grid-row: 1;
		position: sticky;
		left: 0;
		font-weight: 600;
		padding-right: calc(var(--carousel-dots) * 14px + 8px);
	}
	.carousel[data-layout='strip'] :global(.block-list > .block-host:not(:first-child)) {
		grid-row: 2;
		aspect-ratio: 3 / 2;
		min-width: 0;
		overflow: hidden;
		scroll-snap-align: start;
		display: grid;
		place-items: center;
		container-type: size;
		border-radius: var(--md-image-radius);
		background: var(--color-bg-secondary);
	}
	/* A picture keeps its own size, centred on the frame's wash, and a larger one shrinks to fit. */
	.carousel[data-layout='strip'] :global(.block-list > .block-host > [data-picture-line]) {
		text-align: center;
	}
	.carousel[data-layout='strip'] :global(.block-list > .block-host:not(:first-child) img) {
		max-width: 100%;
		object-fit: contain;
	}
	@supports (width: 1cqw) {
		.carousel[data-layout='strip'] :global(.block-list > .block-host:not(:first-child) img) {
			max-width: 100cqw;
			max-height: 100cqh;
		}
	}

	.carousel-dots {
		position: absolute;
		top: 0;
		right: 0;
		height: calc(1.6em + 4px);
		display: flex;
		align-items: center;
		z-index: 1;
	}
	.carousel-dot {
		width: 14px;
		height: 18px;
		padding: 0;
		border: none;
		background: transparent;
		cursor: pointer;
		display: grid;
		place-items: center;
	}
	.carousel-dot::before {
		content: '';
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--color-ui-muted);
		opacity: 0.5;
		transition:
			opacity 120ms ease-out,
			background-color 120ms ease-out;
	}
	.carousel-dot:hover::before {
		opacity: 0.85;
	}
	.carousel-dot[aria-current='true']::before {
		background: var(--color-text-primary);
		opacity: 1;
	}
	.carousel-count {
		font: 12px/1 var(--font-ui);
		color: var(--color-ui-muted);
		font-variant-numeric: tabular-nums;
		padding: 0 4px;
	}

	/* The frame's box over the strip, which ends where the one-line caption starts. */
	.carousel-frame {
		position: absolute;
		left: 0;
		right: 0;
		bottom: calc(0.875em * 1.6 + 4px);
		aspect-ratio: 3 / 2;
		pointer-events: none;
	}
	.carousel-arrow {
		position: absolute;
		top: 50%;
		translate: 0 -50%;
		width: 26px;
		height: 26px;
		display: grid;
		place-items: center;
		padding: 0;
		border: none;
		border-radius: 6px;
		background: var(--color-bg);
		color: var(--color-text-secondary);
		box-shadow: var(--menu-shadow);
		cursor: pointer;
		opacity: 0;
		pointer-events: none;
		transition: opacity 120ms ease-out;
		z-index: 1;
	}
	.carousel-arrow svg {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.75;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.carousel-arrow.previous {
		left: 8px;
	}
	.carousel-arrow.next {
		right: 8px;
	}
	.carousel-arrow:hover {
		color: var(--color-text-primary);
	}
	.carousel-arrow:focus-visible {
		outline: 1px solid var(--color-accent);
		outline-offset: -1px;
	}
	/* A selected picture's resize pill holds the frame's right edge, so the arrows step aside then. */
	.carousel:not(.picture-selected):is(:hover, :focus-within)
		.carousel-arrow:not([aria-disabled='true']),
	.carousel-arrow:focus-visible {
		opacity: 1;
		pointer-events: auto;
	}
	.carousel-arrow[aria-disabled='true']:focus-visible {
		opacity: 0.4;
	}

	/* One line, empty or not, so a step never moves the page under it. */
	.carousel-caption {
		margin: 0;
		height: 1.6em;
		padding: 2px 0;
		font-size: 0.875em;
		line-height: 1.6;
		color: var(--color-ui-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.carousel-said {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.carousel-hint {
		color: var(--color-ui-dulled);
	}

	/* Empty, the box is its title line and one line of hint, over the blank slide where there is one. */
	.carousel-empty {
		margin: 0;
		padding: 2px 0;
	}
	.carousel[data-layout='empty'] :global(.block-list > .block-host:nth-child(2)) {
		position: relative;
	}
	.carousel-empty::before,
	.carousel[data-layout='empty'] :global(.block-list > .block-host:nth-child(2))::before {
		content: 'No pictures yet. Drop or paste some, or add pictures.';
		position: absolute;
		padding: 2px 0;
		color: var(--md-placeholder-color);
		pointer-events: none;
	}
	.carousel-empty::before {
		position: static;
	}
	.carousel:not([data-layout='source'])
		:global(.block-list > .block-host:first-child [data-content-empty]:not(:focus-within))::before {
		content: 'Title';
		color: var(--color-ui-dulled);
		pointer-events: none;
	}

	/* Source mode shows the box as the editor draws a `:::` box no plugin claims. */
	.carousel[data-layout='source'] {
		border-left: 2px solid var(--color-ui-muted);
		padding-left: 0.75em;
		margin: 6px 0;
	}

	@media (hover: none) {
		.carousel-arrow {
			display: none;
		}
		.carousel-dot {
			width: 18px;
			height: 24px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.carousel-dot::before,
		.carousel-arrow {
			transition: none;
		}
	}
	/* On paper every slide shows, one under the other. */
	@media print {
		.carousel[data-layout] :global(.block-list.block-list) {
			display: block;
			overflow: visible;
		}
		.carousel[data-layout] :global(.block-list > .block-host) {
			aspect-ratio: auto;
		}
		.carousel-dots,
		.carousel-arrow,
		.carousel-caption {
			display: none;
		}
	}
</style>
