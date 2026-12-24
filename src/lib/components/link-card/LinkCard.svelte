<script lang="ts">
	import { neverACommand } from '../../browser/composition';
	import { untrack } from 'svelte';
	import { rendered } from '../../rendered';
	import { mergedText } from '../../tree-operations/byte-changes';
	import {
		LINK_CARD_LABEL,
		LINK_CARD_OPEN,
		LINK_CARD_REMOVE,
		LINK_CARD_TEXT,
		LINK_CARD_URL
	} from '../../a11y-strings';
	import MenuIcon from '../menu/MenuIcon.svelte';

	// The text and URL panel over one link. Enter commits; every other close is the host's. Not
	// `aria-modal`: a clicked card sits beside a live caret, its focus trap live once focus enters.
	let {
		text,
		textEditable,
		url,
		canWrite,
		focusEpoch,
		onCommit,
		onOpenLink,
		onRemove,
		opensCard,
		resolveHref
	}: {
		/** The text the link shows, and whether the field may change it: not past formatting. */
		text: string;
		textEditable: boolean;
		url: string;
		/** Bumped by each keyboard entry; the field takes focus when it changes. */
		focusEpoch: number;
		/** False when the write path refuses this construct outright: a link owned by an inline
		 *  syntax handler. Enter then does nothing rather than silently dropping the edit. */
		canWrite: boolean;
		onCommit: (url: string, text: string) => void;
		onOpenLink: (url: string, event: MouseEvent) => void;
		/** Absent in create mode: there is no construct to remove until Enter writes one. */
		onRemove?: () => void;
		/** Whether a keypress is a chord the keymap binds to opening this card. */
		opensCard: (e: KeyboardEvent) => boolean;
		/** The href as the render path resolves it: a consumer rewrite, then the scheme
		 *  allowlist. Undefined means a blocked scheme, which Open must never be handed. */
		resolveHref: (url: string) => string | undefined;
	} = $props();

	let draft = $state(untrack(() => url));
	let textDraft = $state(untrack(() => text));
	// Open hands a typed URL to the host's opener, so it gets the render path's scheme check;
	// an empty draft would resolve as a relative URL, so it is refused too.
	const openable = $derived(draft.trim() === '' ? undefined : resolveHref(draft));
	let seed = untrack(() => url);
	let textSeed = untrack(() => text);
	let cardEl: HTMLDivElement | undefined = $state();
	let urlInput: HTMLInputElement | undefined = $state();
	// Starts at the click's zero rather than at the prop: a card mounted by the chord already
	// has a non-zero counter, and starting from the prop would read that as "nothing to do".
	let focusedEpoch = 0;

	$effect(() => {
		if (focusEpoch === focusedEpoch) return;
		focusedEpoch = focusEpoch;
		// After the render, not now: focusing the field before the host has placed the card, while it
		// still sits at the editor's origin, scrolls the viewport to the top of the document.
		void rendered().then(() => {
			urlInput?.focus();
			urlInput?.select();
		});
	});

	// A write from outside the card (an undo, another person's) goes under the drafts, or Enter would
	// put the earlier bytes back.
	$effect(() => {
		const [liveUrl, liveText] = [url, text];
		untrack(() => {
			draft = mergedText(seed, draft, liveUrl);
			textDraft = mergedText(textSeed, textDraft, liveText);
		});
		seed = liveUrl;
		textSeed = liveText;
	});

	function focusStops(): HTMLElement[] {
		return cardEl
			? Array.from(cardEl.querySelectorAll<HTMLElement>('input, button:not([disabled])'))
			: [];
	}

	function stepTrap(backwards: boolean): void {
		const stops = focusStops();
		if (stops.length === 0) return;
		const current =
			document.activeElement instanceof HTMLElement ? stops.indexOf(document.activeElement) : -1;
		const next = (current === -1 ? 0 : current + (backwards ? -1 : 1)) % stops.length;
		stops[(next + stops.length) % stops.length].focus();
	}

	/** The URL and text a commit would write, or null for none: a link with no text has nothing to
	 *  click, so an emptied text field writes nothing. */
	export function pendingEdit(): { url: string; text: string } | null {
		if (!canWrite || (textDraft.trim() === '' && textDraft !== text)) return null;
		return { url: draft, text: textDraft };
	}

	function handleKeyDown(e: KeyboardEvent): void {
		// An IME's confirm and step keys are the composition's, never the card's.
		if (neverACommand(e)) return;
		if (e.key === 'Tab') {
			e.preventDefault();
			stepTrap(e.shiftKey);
			return;
		}
		if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
			e.preventDefault();
			const edit = pendingEdit();
			if (edit) onCommit(edit.url, edit.text);
			return;
		}
		// The chord that opens the card does nothing inside it, but is still consumed so the
		// browser never runs its own action for that chord.
		if (opensCard(e)) e.preventDefault();
	}
</script>

<div
	bind:this={cardEl}
	class="md-link-card"
	data-link-card
	role="dialog"
	aria-label={LINK_CARD_LABEL}
	tabindex="-1"
	onkeydown={handleKeyDown}
>
	<label class="md-link-card-field md-link-card-text">
		<span class="md-link-card-caption">Text</span>
		<input
			bind:value={textDraft}
			type="text"
			aria-label={LINK_CARD_TEXT}
			readonly={!textEditable}
		/>
	</label>
	<label class="md-link-card-field">
		<span class="md-link-card-caption">URL</span>
		<input
			bind:this={urlInput}
			bind:value={draft}
			type="text"
			aria-label={LINK_CARD_URL}
			placeholder="https://"
		/>
	</label>
	<div class="md-link-card-actions">
		<button
			type="button"
			class="md-link-card-btn"
			aria-label={LINK_CARD_OPEN}
			title={LINK_CARD_OPEN}
			disabled={openable === undefined}
			onclick={(e) => openable !== undefined && onOpenLink(openable, e)}
		>
			<MenuIcon name="external-link" />
		</button>
		{#if onRemove}
			<button
				type="button"
				class="md-link-card-btn"
				aria-label={LINK_CARD_REMOVE}
				title={LINK_CARD_REMOVE}
				onclick={onRemove}
			>
				<MenuIcon name="unlink" />
			</button>
		{/if}
	</div>
</div>

<style>
	/* Styled like the editor's menus (`.md-menu`, editor.css) and the image alt field, so the card
	   reads as one of the editor's popovers rather than a form. */
	.md-link-card {
		position: absolute;
		top: 0;
		left: 0;
		z-index: 100;
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 10px 6px;
		width: 300px;
		padding: 8px 8px 8px 10px;
		box-sizing: border-box;
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		border-radius: 8px;
		box-shadow: var(--menu-shadow, 0 12px 32px rgba(0, 0, 0, 0.5), 0 2px 8px rgba(0, 0, 0, 0.35));
		font-family: var(--font-ui, system-ui, sans-serif);
		font-size: 13px;
		line-height: 1.4;
		color: var(--color-text-primary);
	}
	.md-link-card-field {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 5px;
	}
	.md-link-card-text {
		flex-basis: 100%;
	}
	.md-link-card-text input[readonly] {
		color: var(--color-text-muted);
	}
	.md-link-card-caption {
		font-size: 10.5px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--color-text-muted);
	}
	/* Underlined, not boxed: a box inside the rounded card would read as a frame in a frame. */
	.md-link-card-field input {
		width: 100%;
		box-sizing: border-box;
		background: transparent;
		color: var(--color-text-primary);
		border: none;
		border-bottom: 1px solid var(--color-border);
		border-radius: 0;
		padding: 3px 1px 5px;
		font-family: inherit;
		font-size: 13px;
		line-height: 1.4;
		outline: none;
		transition: border-color 120ms ease-out;
	}
	.md-link-card-field input:focus {
		border-bottom-color: var(--color-accent);
	}
	.md-link-card-field input::placeholder {
		color: var(--color-text-muted);
	}
	.md-link-card-actions {
		display: flex;
		gap: 2px;
		/* The buttons sit level with the input's rule, not with the caption. */
		padding-bottom: 1px;
	}
	.md-link-card-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		padding: 0;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: var(--color-ui-muted);
		cursor: pointer;
	}
	.md-link-card-btn:hover:not(:disabled),
	.md-link-card-btn:focus-visible {
		background: var(--menu-item-hover, rgba(255, 255, 255, 0.07));
		color: var(--color-text-primary);
		outline: none;
	}
	.md-link-card-btn:disabled {
		opacity: 0.4;
		cursor: default;
	}
</style>
