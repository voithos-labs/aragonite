<!--
  A carousel's drawing: the title line with its dots and its `+`, the strip of slides in a frame as
  tall as the tallest picture, the arrows over it and the shown picture's alt as the caption. The
  strip is the editor's own child list, laid out sideways and scrolled, so a caret, a find or an undo
  that lands in a hidden slide scrolls it into view and the shown slide is always read back from the
  scroll. Pictures waiting on the host's import (a paste's, a drop's, the `+`'s) stand in the frame,
  dimmed, until it answers.
  A dot dragged along its row, or a menu row, moves its picture among the others.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import {
		neverACommand,
		rendered,
		type Block,
		type ContainerDrawContext,
		type ImportOutcome,
		type ImportTicket,
		type Selection
	} from '@voithos-labs/aragonite/plugin';
	import { trimWhitespace } from '@voithos-labs/aragonite/plugin/grammar';
	import type { SvelteBlockProps } from '@voithos-labs/aragonite/svelte';
	import type { CarouselData } from './carousel-plugin';
	import { claimOf, frameCap, noteLoaded, UNCAPPED } from './frame';
	import { landsAt, pictureSteps, slideMove } from './reorder';
	import { isEmpty, isPicture, isWithin, slideAt, slideHolding, stepTarget } from './strip';

	let { block, ctx, Slot }: SvelteBlockProps<CarouselData, ContainerDrawContext> = $props();

	// Past this many slides the dots give way to a counter, which a phone's title line can hold.
	const MOST_DOTS = 10;
	const STEP_MS = 180;
	// A press on a dot that moves less than this is a click.
	const DRAG_PX = 4;

	/** Pictures waiting on the host's import. `slot` is the last one their ticket named, since a
	 *  ticket whose pictures land names none. */
	interface Wait {
		ticket: ImportTicket;
		urls: string[];
		slot: number;
	}

	let shown = $state(0);
	let caretSlide = $state<number | null>(null);
	let stepping = $state(false);
	let steps = 0;
	let waits = $state.raw<Wait[]>([]);
	// The frame shows the first waiting picture until the person steps or moves the caret.
	let viewing = $state(false);
	let failure = $state.raw<{ files: readonly File[]; slot: number } | null>(null);
	let fresh = $state.raw<{ from: number; to: number } | null>(null);
	let picker = $state<HTMLInputElement>();
	let gone = false;
	/** The slides' texts as last drawn. */
	let texts: string[] = [];
	/** The picture a dragged dot carries, and the slot it would land at: null where it stands. */
	let lift = $state.raw<{ slide: Block; slot: number | null } | null>(null);
	/** The dot under a held button, and where along the row it was pressed. */
	let held: { slide: Block; x: number } | null = null;
	// The dot last right-clicked, whose picture the menu is about.
	let pointed: Block | null = null;
	/** The slides' `max-height`, under their 3:2. */
	let cap = $state(UNCAPPED);

	// A copy, since a move hands over the same block and list, whose reads answer anew.
	const slides = $derived([...block.children]);
	const count = $derived(slides.length);
	const empty = $derived(isEmpty(block));
	const layout = $derived(ctx.mode.markers === 'shown' ? 'source' : empty ? 'empty' : 'strip');
	const stacked = $derived(layout !== 'strip');
	const at = $derived(Math.min(shown, Math.max(count - 1, 0)));
	const pictured = $derived(isPicture(slides[at]));
	const alt = $derived(pictured ? trimWhitespace(slides[at].textContent) : '');
	// A caret beside a slide's lone picture holds that picture selected.
	const pictureSelected = $derived(caretSlide !== null && isPicture(slides[caretSlide]));
	const name = $derived(
		trimWhitespace(block.title?.text ?? '') ||
			(empty ? 'No pictures' : count === 1 ? '1 picture' : `${count} pictures`)
	);
	const adds = $derived(ctx.mode.editable && ctx.editor.canImportImages);
	const drag = $derived(ctx.drag);
	const slotOf = (wait: Wait) => wait.ticket.slot() ?? wait.slot;
	/** Each waiting picture's slot as the document stands now: a write inside the box redraws it. */
	const waiting = $derived.by(() => {
		void block;
		return waits.flatMap((wait) => wait.ticket.files.map(() => slotOf(wait)));
	});
	const pending = $derived(viewing ? waits[0] : undefined);
	/** The dots in document order: a slide's, a waiting picture's ring, and the drop's tick. */
	const marks = $derived.by(() => {
		const out: ({ key: string } & ({ slide: number } | { ring: boolean } | { tick: true }))[] = [];
		const drop = drag?.slot ?? lift?.slot;
		for (let i = 0; i <= count; i++) {
			if (drop === i) out.push({ key: 'tick', tick: true });
			waiting.forEach((slot, k) => slot === i && out.push({ key: `ring ${k}`, ring: k === 0 }));
			if (i < count) out.push({ key: `slide ${i}`, slide: i });
		}
		return out;
	});
	// A picture still importing holds its slot in the document as it stands, so none moves meanwhile.
	const movable = $derived(ctx.mode.editable && count > 1 && waits.length === 0);
	const dots = $derived(count + waiting.length);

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
		pointed = null;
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
		viewing = false;
		show(target);
		if (caretSlide !== null && caretSlide !== target) void ctx.editor.select(slides[target].from);
	}

	function follow(selection: Selection | null) {
		const index =
			selection && isWithin(block, selection) ? slideHolding(slides, selection.head) : -1;
		caretSlide = index >= 0 ? index : null;
		if (index < 0) return;
		viewing = false;
		show(index);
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

	// A step's own frames are no swipe: read mid-step, the strip would name the slide it left.
	function readScroll() {
		if (stacked || stepping) return;
		const list = strip();
		shown = slideAt(list.scrollLeft, list.clientWidth, count);
	}

	/** Moves slide `from` to stand at `to`, as one undo step, and shows it there; a caret on a slide
	 *  goes along with it. */
	async function movePicture(from: number, to: number) {
		const { editor } = ctx;
		const { writes, at: start } = slideMove(slides, from, to, editor.doc);
		const head = editor.selection?.head ?? 0;
		const inIt = caretSlide === from ? Math.max(head - slides[from].from, 0) : 0;
		const draft = editor.edit();
		for (const { text, ...range } of writes) draft.replace(range, text);
		const { ok } = await draft.commit(caretSlide === null ? {} : { caret: start + inIt });
		await rendered();
		if (ok && !gone) show(to);
	}

	const steppers = {
		// A write since then can have replaced the dot's picture; the one shown stands in for it.
		meant: () => (pointed && slides.includes(pointed) ? slides.indexOf(pointed) : at),
		can: (by: number) => movable && !!slides[steppers.meant() + by],
		move: (by: number) => void movePicture(steppers.meant(), steppers.meant() + by)
	};
	$effect(() => void pictureSteps.set(block, steppers));

	const letGo = () => void (held = lift = null);

	function press(e: PointerEvent & { currentTarget: HTMLElement }, slide: Block) {
		if (!e.isPrimary || e.button) return;
		held = { slide, x: e.clientX };
		// So the row hears a pointer that leaves it; the release is still a click on the dot.
		e.currentTarget.setPointerCapture(e.pointerId);
	}

	/** A pressed dot carries its picture once the pointer moves along the row. */
	function carry(e: PointerEvent & { currentTarget: HTMLElement }) {
		if (!held || !e.isPrimary) return;
		const from = movable ? slides.indexOf(held.slide) : -1;
		// No button held: the release was lost.
		if (!e.buttons || from < 0) return letGo();
		if (!lift && Math.abs(e.clientX - held.x) < DRAG_PX) return;
		// The row holds the pointer from here, so the release is no click on the dot.
		if (!lift) e.currentTarget.setPointerCapture(e.pointerId);
		const slot = slotUnder(e.currentTarget, e.clientX);
		lift = { slide: held.slide, slot: landsAt(from, slot) === from ? null : slot };
	}

	function release(e: PointerEvent) {
		if (!e.isPrimary) return;
		const from = lift && movable ? slides.indexOf(lift.slide) : -1;
		const slot = lift?.slot ?? null;
		letGo();
		// A write since the last move can have taken slides away.
		if (from >= 0 && slot !== null && slot <= count) void movePicture(from, landsAt(from, slot));
	}

	function escape(e: KeyboardEvent) {
		if (!lift || e.key !== 'Escape' || neverACommand(e)) return;
		e.preventDefault();
		e.stopPropagation();
		letGo();
	}

	/** The slot under viewport `x` among the dots of `row`: how many have their middle left of it. */
	const slotUnder = (row: HTMLElement, x: number) =>
		[...row.querySelectorAll('.carousel-dot')].filter((dot) => {
			const { left, right } = dot.getBoundingClientRect();
			return (left + right) / 2 < x;
		}).length;

	/** Hands `files` to the host's import, to land as slides at `slot`. */
	function add(files: readonly File[], slot: number) {
		ctx.editor.importImages(files, { into: block, slot });
	}

	/** Shows an import waiting in the carousel, until it settles. */
	function track(ticket: ImportTicket) {
		if (waits.some((wait) => wait.ticket === ticket)) return;
		const urls = ticket.files.map((f) => URL.createObjectURL(f));
		const wait = { ticket, urls, slot: ticket.slot() ?? 0 };
		failure = fresh = null;
		[waits, viewing] = [[...waits, wait], true];
		void ticket.settled.then((outcome) => settle(wait, outcome));
	}

	async function settle(wait: Wait, { landed, failed }: ImportOutcome) {
		waits = waits.filter((other) => other !== wait);
		wait.urls.forEach((url) => URL.revokeObjectURL(url));
		viewing &&= waits.length > 0;
		// A retry goes where the first failed file would have stood among those that landed.
		const { files } = wait.ticket;
		const before = landed.filter((f) => files.indexOf(f) < files.indexOf(failed[0]));
		if (failed.length) failure = { files: failed, slot: wait.slot + before.length };
		if (!landed.length) return;
		const to = wait.slot + landed.length;
		fresh = { from: wait.slot, to };
		// The first landed slide is scrolled to once it's drawn, unless the carousel itself went by
		// then, or a paste selected one of them, which the strip followed.
		await rendered();
		const pasted = caretSlide !== null && caretSlide >= wait.slot && caretSlide < to;
		if (!gone && !pasted) show(wait.slot);
	}

	/** Fits the frame to the pictures as they're drawn now. */
	function fit() {
		if (stacked) return;
		const drawn = slideElements(strip());
		// Heard mid-write, a slide added or taken isn't drawn yet; the write's own effect fits it.
		if (drawn.length !== count) return;
		const claims = slides.map((slide, i) => claimOf(slide, drawn[i]));
		cap = frameCap(claims, cap);
	}

	function loaded({ target }: Event) {
		if (!(target instanceof HTMLImageElement)) return;
		noteLoaded(target);
		fit();
	}

	function picked() {
		const files = [...(picker?.files ?? [])];
		if (picker) picker.value = '';
		if (files.length) add(files, empty ? 0 : at + 1);
	}

	onMount(() => {
		const list = strip();
		list.addEventListener('scroll', readScroll);
		// A load doesn't bubble.
		ctx.children.addEventListener('load', loaded, true);
		// The editor writes a picture's class as it fails, and its style as a handle resizes it;
		// either is heard before the next paint.
		const resized = new MutationObserver(fit);
		resized.observe(ctx.children, { subtree: true, attributeFilter: ['class', 'style'] });
		const off = ctx.editor.on('selection', ({ selection }) => follow(selection));
		return () => {
			gone = true;
			list.removeEventListener('scroll', readScroll);
			ctx.children.removeEventListener('load', loaded, true);
			resized.disconnect();
			off();
			for (const wait of waits) wait.urls.forEach((url) => URL.revokeObjectURL(url));
		};
	});

	$effect(() => {
		void [slides, stacked];
		untrack(fit);
	});

	// Every import waiting to land here, a paste's and a drop's as well as the `+`'s, is the editor's.
	$effect(() => {
		for (const ticket of ctx.imports) untrack(() => track(ticket));
	});

	$effect(() => {
		void block;
		for (const wait of waits) wait.slot = slotOf(wait);
	});

	// A failure note stays until the next write in the carousel.
	$effect(() => {
		if (!failure) return;
		return ctx.editor.on('edit', ({ changes }) => {
			if (changes.some((c) => c.from <= block.to && c.to >= block.from)) failure = null;
		});
	});

	// A write leaves the strip on the picture it showed, before a paint: where that one stands now, or
	// put back where it was, since a box moved in the page (or stacked by source mode) loses its scroll.
	$effect(() => {
		void stacked;
		const now = slides.map((slide) => slide.text);
		untrack(() => {
			const text = texts[shown];
			const went = now[shown] === text ? -1 : now.findIndex((t, i) => t === text && t !== texts[i]);
			texts = now;
			if (went >= 0) show(went, true);
			else if (at && !stepping && !strip().scrollLeft) show(at, true);
		});
	});
</script>

<svelte:window onkeydowncapture={escape} />

{#snippet note()}
	{#if failure}
		<span class="carousel-failed" role="alert">
			Couldn't add {failure.files.map((file) => file.name).join(', ')}.
		</span>
		<button type="button" class="carousel-text" onclick={() => add(failure!.files, failure!.slot)}>
			Retry
		</button>
		<button type="button" class="carousel-text" onclick={() => (failure = null)}>Dismiss</button>
	{:else if waits.length}
		Adding {waits[0].ticket.files[0].name}…
	{/if}
{/snippet}

<div
	class="carousel"
	class:picture-selected={pictureSelected}
	class:stepping
	class:dragging={!!drag}
	data-layout={layout}
	style:--carousel-dots={dots > MOST_DOTS ? 4 : dots > 1 ? dots : 0}
	style:--carousel-add={adds ? '20px' : '0px'}
	style:--carousel-cap={cap}
	role="group"
	aria-roledescription="carousel"
	aria-label={name}
	onfocusin={followFocus}
	oncontextmenucapture={() => (pointed = null)}
>
	{#if layout !== 'source'}
		<div
			class="carousel-dots"
			class:carrying={!!lift}
			role="presentation"
			contenteditable="false"
			onpointermove={carry}
			onpointerup={release}
			onlostpointercapture={(e) => (!lift || e.target === e.currentTarget) && letGo()}
		>
			{#if layout === 'strip' && dots > MOST_DOTS}
				<span class="carousel-count" aria-hidden="true">{at + 1} / {count}</span>
			{:else if layout === 'strip' && dots > 1}
				{#each marks as mark (mark.key)}
					{#if 'tick' in mark}
						<span class="carousel-tick"></span>
					{:else if 'ring' in mark}
						<button
							type="button"
							tabindex="-1"
							class="carousel-dot waiting"
							aria-hidden="true"
							aria-current={viewing && mark.ring}
							onmousedown={(e) => e.preventDefault()}
							onclick={() => (viewing = true)}
						></button>
					{:else}
						<button
							type="button"
							tabindex="-1"
							class="carousel-dot"
							class:lifted={lift?.slide === slides[mark.slide]}
							class:fresh={fresh && mark.slide >= fresh.from && mark.slide < fresh.to}
							aria-hidden="true"
							aria-label={`Picture ${mark.slide + 1}`}
							aria-current={!viewing && mark.slide === at}
							oncontextmenu={() => (pointed = slides[mark.slide])}
							onpointerdown={(e) => press(e, slides[mark.slide])}
							onmousedown={(e) => e.preventDefault()}
							onclick={() => step(mark.slide - at)}
						></button>
					{/if}
				{/each}
			{/if}
			{#if adds}
				<button
					type="button"
					class="carousel-add"
					aria-label="Add pictures"
					onclick={() => picker?.click()}
				>
					<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg>
				</button>
				<input bind:this={picker} type="file" accept="image/*" multiple hidden onchange={picked} />
			{/if}
		</div>
	{/if}
	<Slot of="children" />
	{#if layout === 'empty'}
		<p class="carousel-empty" class:over={count > 0} contenteditable="false">
			{#if failure || waits.length}
				{@render note()}
				{#if waits.length}<span class="carousel-progress"></span>{/if}
			{:else if adds}
				No pictures yet. Drop or paste some, or <button
					type="button"
					class="carousel-text"
					onclick={() => picker?.click()}
				>
					add pictures
				</button>.
			{:else}
				<!-- With no image import a dropped or pasted file does nothing, so the hint offers neither. -->
				No pictures yet.
			{/if}
		</p>
	{:else if layout === 'strip'}
		<div class="carousel-frame" class:waiting={!!pending}>
			{#if pending}
				<img class="carousel-waiting" src={pending.urls[0]} alt="" />
				<span class="carousel-progress"></span>
			{/if}
			{#if drag?.slot === at || drag?.slot === at + 1}
				<span class="carousel-edge" class:after={drag.slot === at + 1}></span>
			{/if}
			{#if count > 1}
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
			{/if}
		</div>
		<p
			class="carousel-caption"
			class:failing={!!failure}
			contenteditable="false"
			aria-live={ctx.mode.editable ? 'off' : 'polite'}
		>
			{#if failure || pending}
				{@render note()}
			{:else}
				<span class="carousel-said">Picture {at + 1} of {count}{alt ? ',' : ''}</span>
				{#if alt}
					{alt}
				{:else if caretSlide === at && pictured}
					<span class="carousel-hint" aria-hidden="true">Add alt text</span>
				{/if}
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
	}
	.carousel:not([data-layout='source']) :global(.block-list > .block-host:first-child) {
		padding-right: calc(var(--carousel-dots) * 14px + 8px + var(--carousel-add));
	}
	.carousel[data-layout='strip'] :global(.block-list > .block-host:not(:first-child)) {
		grid-row: 2;
		overflow: hidden;
		scroll-snap-align: start;
		/* One flick, one picture, however fast. */
		scroll-snap-stop: always;
		background: var(--color-bg-secondary);
	}
	/* Every slide, and the frame over them, is 3:2 or as tall as the tallest picture, whichever is
	   less. The least width keeps the cap from narrowing the 3:2 along with it. */
	.carousel[data-layout='strip'] :global(.block-list > .block-host:not(:first-child)),
	.carousel-frame {
		aspect-ratio: 3 / 2;
		min-width: 100%;
	}
	@media not print {
		.carousel[data-layout='strip'] {
			container-type: inline-size;
		}
		.carousel[data-layout='strip'] :global(.block-list > .block-host:not(:first-child)),
		.carousel-frame {
			max-height: var(--carousel-cap);
		}
	}
	/* A slide, and the frame while a picture waits in it, lay their picture out by one rule, so the
	   picture lands where it waited. */
	.carousel[data-layout='strip'] :global(.block-list > .block-host:not(:first-child)),
	.carousel-frame.waiting {
		display: grid;
		place-items: center;
		container-type: size;
		border-radius: var(--md-image-radius);
	}
	/* A picture keeps its own size, centred on the frame's wash, and a larger one shrinks to fit. A
	   cropped one shrinks by its box: the picture inside may be zoomed past the frame. */
	.carousel[data-layout='strip'] :global(.block-list > .block-host > [data-picture-line]) {
		text-align: center;
	}
	.carousel[data-layout='strip']
		:global(
			.block-list
				> .block-host:not(:first-child)
				:is(.md-image-cropped, img:not(.md-image-cropped > img))
		),
	.carousel-waiting {
		max-width: 100%;
		object-fit: contain;
	}
	@supports (width: 1cqw) {
		.carousel[data-layout='strip']
			:global(
				.block-list
					> .block-host:not(:first-child)
					:is(.md-image-cropped, img:not(.md-image-cropped > img))
			),
		.carousel-waiting {
			max-width: 100cqw;
			max-height: 100cqh;
		}
	}

	/* A picture with nothing to show (missing, refused or not loaded yet) draws no box inside the
	   frame, whatever a host's style gives it. */
	.carousel[data-layout='strip']
		:global(
			.block-list
				> .block-host:not(:first-child)
				:is(.md-image-broken, .md-image-blocked, .md-image-placeholder)
		) {
		border: none;
		background: none;
	}
	/* Alone in its slide it is the whole frame, its message in the middle. The `br` ends a line
	   that ends with a picture, so a slide with text under one keeps room for the text. */
	@supports (width: 1cqw) {
		.carousel[data-layout='strip']
			:global(
				.block-list
					> .block-host:not(:first-child)
					> [data-picture-line]
					> :is(.md-image-broken, .md-image-blocked, .md-image-placeholder):only-of-type:has(+ br)
			) {
			display: inline-grid;
			place-content: center;
			box-sizing: border-box;
			min-width: 100cqw;
			max-width: 100cqw;
			min-height: 100cqh;
			max-height: 100cqh;
			margin: 0;
			padding: 0;
		}
	}

	.carousel-dots {
		position: absolute;
		top: 0;
		right: 0;
		height: calc(1.6em + 4px);
		display: flex;
		z-index: 1;
		cursor: default;
	}
	/* Each dot, and the `+`, is a button the title line's full height, so no strip of the title shows
	   its text cursor between them. */
	.carousel-dot {
		width: 14px;
		padding: 0;
		border: none;
		background: transparent;
		cursor: pointer;
		display: grid;
		place-items: center;
		/* A finger along the dots carries one, and never scrolls the page. */
		touch-action: none;
	}
	.carousel-dots.carrying {
		cursor: grabbing;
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
	.carousel-dot.lifted::before {
		background: var(--color-accent);
		opacity: 1;
	}
	/* A picture still importing: a ring, not a dot, until its bytes land. */
	.carousel-dot.waiting::before {
		background: transparent;
		box-shadow: inset 0 0 0 1.25px var(--color-ui-muted);
		opacity: 0.9;
	}
	.carousel-dot.waiting[aria-current='true']::before {
		box-shadow: inset 0 0 0 1.25px var(--color-text-primary);
	}
	.carousel-dot.fresh::before {
		animation: carousel-fresh var(--md-kind-cue-duration) ease-out;
	}
	@keyframes carousel-fresh {
		from {
			background: var(--color-accent);
			opacity: 1;
		}
	}
	/* Where a dragged picture lands, between the two dots it would stand between. */
	.carousel-tick {
		position: relative;
		align-self: stretch;
	}
	.carousel-tick::before {
		content: '';
		position: absolute;
		top: 3px;
		bottom: 3px;
		left: -1px;
		width: 2px;
		border-radius: 2px;
		background: var(--color-accent);
	}
	.carousel-add {
		width: 20px;
		display: grid;
		place-items: center;
		padding: 0;
		border: none;
		background: transparent;
		color: var(--color-ui-muted);
		cursor: pointer;
		opacity: 0;
		transition: opacity 120ms ease-out;
	}
	/* The hover square, behind the sign: rounding the button itself would open gaps at its corners. */
	.carousel-add::before {
		content: '';
		width: 20px;
		height: 20px;
		border-radius: var(--radius-ui, 3px);
	}
	.carousel-add svg,
	.carousel-add::before {
		grid-area: 1 / 1;
	}
	.carousel-add svg {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
	}
	.carousel-add:hover {
		color: var(--color-text-primary);
	}
	.carousel-add:hover::before {
		background: var(--color-ui-faint);
	}
	.carousel:is(:hover, :focus-within) .carousel-add,
	.carousel[data-layout='empty'] .carousel-add {
		opacity: 1;
	}
	.carousel-count {
		align-self: center;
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
		bottom: calc(0.875em * 1.6);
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
	.carousel-arrow:focus-visible,
	.carousel-add:focus-visible,
	.carousel-text:focus-visible {
		outline: 1px solid var(--color-accent);
		outline-offset: -1px;
	}
	/* A selected picture's resize pill holds the frame's right edge, and a drag's cue holds both
	   edges, so the arrows step aside then. */
	.carousel:not(.picture-selected, .dragging):is(:hover, :focus-within)
		.carousel-arrow:not([aria-disabled='true']),
	.carousel-arrow:focus-visible {
		opacity: 1;
		pointer-events: auto;
	}
	.carousel-arrow[aria-disabled='true']:focus-visible {
		opacity: 0.4;
	}

	/* A dragged picture: the editor's drag tint over the box, and the line where it lands. */
	.carousel.dragging {
		background: var(--reorder-scope-bg);
		border-radius: 4px;
	}
	.carousel-edge {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 2px;
		width: 2px;
		border-radius: 2px;
		background: var(--color-accent);
		box-shadow: 0 0 0 2px var(--color-bg);
		z-index: 2;
	}
	.carousel-edge.after {
		left: auto;
		right: 2px;
	}

	/* The wait: the person's own picture, dimmed, with a thin line moving along the frame's foot.
	   The wash is see-through, so the page colour under it hides the slide the frame covers. */
	.carousel-frame.waiting {
		background:
			linear-gradient(var(--color-bg-secondary), var(--color-bg-secondary)), var(--color-bg);
	}
	.carousel-waiting {
		border-radius: var(--md-image-radius);
		opacity: 0.5;
		filter: saturate(0.6);
	}
	.carousel-progress {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 2px;
		overflow: hidden;
	}
	.carousel-progress::before {
		content: '';
		position: absolute;
		inset: 0 auto 0 0;
		width: 30%;
		background: var(--color-accent);
		animation: carousel-progress 1.1s ease-in-out infinite;
	}
	@keyframes carousel-progress {
		from {
			translate: -100% 0;
		}
		to {
			translate: 340% 0;
		}
	}
	.carousel-failed {
		color: var(--color-error);
	}
	/* A long name gives way, so Retry and Dismiss stay in reach on a narrow column. */
	.carousel-caption.failing {
		display: flex;
	}
	.carousel-caption.failing .carousel-failed {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.carousel-text {
		font: inherit;
		color: var(--color-ui-muted);
		background: none;
		border: none;
		border-radius: var(--radius-ui, 3px);
		padding: 0 4px;
		cursor: pointer;
		text-decoration: underline transparent;
		text-underline-offset: 2px;
		pointer-events: auto;
	}
	.carousel-text:hover {
		color: var(--color-text-primary);
		text-decoration-color: currentColor;
	}
	.carousel-empty .carousel-text {
		padding: 0;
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
		position: relative;
		margin: 0;
		padding: 2px 0;
		color: var(--md-placeholder-color);
	}
	/* Pulled up over the blank slide's one line, so a hint that wraps on a phone pushes the page
	   down rather than running over the title. */
	.carousel-empty.over {
		margin-top: calc(-1lh - 4px);
		pointer-events: none;
	}
	.carousel.dragging .carousel-empty::after {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		bottom: -1px;
		height: 2px;
		border-radius: 2px;
		background: var(--color-accent);
	}
	/* The hint stands until a title is typed, out of the line so the caret keeps its place; where the
	   caret shows the line's `:::carousel`, it makes way. */
	.carousel:not([data-layout='source'])
		:global(
			.block-list
				> .block-host:first-child
				[data-content-empty]:is([data-name-hidden], :not(:focus-within))::before
		) {
		content: 'Title';
		float: left;
		height: 0;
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
		.carousel-add {
			opacity: 1;
		}
		.carousel-dot {
			width: 18px;
		}
		.carousel-add {
			width: 24px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.carousel-dot::before,
		.carousel-arrow,
		.carousel-add {
			transition: none;
			animation: none;
		}
		.carousel-progress::before {
			width: 100%;
			animation: none;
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
		.carousel-frame,
		.carousel-arrow,
		.carousel-empty,
		.carousel-caption {
			display: none;
		}
	}
</style>
